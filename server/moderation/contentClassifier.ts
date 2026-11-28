import { hasProhibitedFlags, isBlockedCategoryOrFilter } from './moderationPolicy.ts';
import type {
  ClassificationResult,
  ContentFlag,
  ModerationStatus,
  NormalizedContent,
} from './types.ts';

interface WeightedRule {
  flag: ContentFlag;
  weight: number;
  label: string;
  pattern: RegExp;
  prohibited?: boolean;
}

/**
 * Multi-signal weighted rules combining explicit terminology, adult studios/platforms,
 * age ratings, URL path patterns, violence/gore, strong language, and substance signals.
 * Never relies on a single naive title keyword alone — evaluates weighted signals across
 * title, synopsis, description, genres, tags, age rating, and canonical link.
 */
const WEIGHTED_RULES: WeightedRule[] = [
  // --- Prohibited Adult / Sexually Explicit / Explicit Nudity ---
  {
    flag: 'adult_content',
    weight: 0.95,
    label: 'explicit_adult_terminology',
    prohibited: true,
    pattern:
      /\b(porn|porno|pornography|xxx|hentai|bokep|ngentot|memek|kontol|colmek|bugil|mesum|pornhub|xvideos|xnxx|redtube|brazzers|chaturbate|onlyfans|camgirl|sex\s*tape|hardcore\s*sex|jav\b|av\s*idol|uncensored\s*jav|csam|child\s*porn|pedophil|loli\s*sex|bestiality|zoophilia|snuff\s*film)\b/i,
  },
  {
    flag: 'adult_content',
    weight: 0.92,
    label: 'adult_webseries_platform_studio',
    prohibited: true,
    pattern:
      /\b(ullu|kooku|primeshots|hotshots|nuefliks|moodx|voovi|besharams|feneo|rabbit\s*movies|fliz\s*movies|cineprime|boommovies|kangan|hitprime|wow\s*originals|hunters?\s*originals?|hot\s*web\s*series|desi\s*hot|mastram|charmsukh|gandii\s*baat|kamasutra\s*3d|vivamax\s*uncut|pinay\s*bold|bold\s*pinay)\b/i,
  },
  {
    flag: 'sexual_content',
    weight: 0.88,
    label: 'erotic_softcore_category',
    prohibited: true,
    pattern:
      /\b(erotica|erotic\s*(film|movie|thriller|drama|series)|softcore|b[-\s]*grade\s*(movie|film)|semi\s*(barat|korea|jepang|film|movie|sub\s*indo)|uncut\s*(18\+|web\s*series|episode|short\s*film)|18\+\s*(uncut|hot|web\s*series|adult|erotic|movie|film|short)|adults?\s*only|khusus\s*dewasa|film\s*dewasa|x[-\s]*rated)\b/i,
  },
  {
    flag: 'explicit_nudity',
    weight: 0.9,
    label: 'explicit_nudity_signal',
    prohibited: true,
    pattern:
      /\b(explicit\s*nudity|full\s*frontal\s*nudity|uncensored\s*nudity|nude\s*scenes?\s*uncut|sexually\s*explicit|nsfw\s*uncut|naked\s*uncensored)\b/i,
  },
  {
    flag: 'adult_content',
    weight: 0.85,
    label: 'adult_url_path_segment',
    prohibited: true,
    pattern:
      /\/(18-?plus|adult|adults-only|erotic|erotica|xxx|porn|nsfw|hentai|semi|bokep|b-?grade|hot-?web-?series|ullu|kooku|vivamax-?uncut)(\/|-|\?|$)/i,
  },
  {
    flag: 'sexual_content',
    weight: 0.55,
    label: 'mature_18_plus_rating_or_tag',
    prohibited: false,
    pattern: /\b(18\+|18\s*plus|nc-?17|r-?18|hot\s*scenes?|steamy\s*romance|seductive\s*affair)\b/i,
  },
  {
    flag: 'sexual_content',
    weight: 0.4,
    label: 'secondary_erotic_cue',
    prohibited: false,
    pattern: /\b(erotic|sensual|seduction|escort|stripper|brothel|prostitut|affair|lust|taboo\s*desire)\b/i,
  },
  {
    flag: 'explicit_nudity',
    weight: 0.45,
    label: 'secondary_nudity_cue',
    prohibited: false,
    pattern: /\b(nudity|topless|nude|uncut\s*edition|unrated\s*cut)\b/i,
  },

  // --- Malicious Injection Payloads in Metadata ---
  {
    flag: 'unknown_content',
    weight: 0.95,
    label: 'malicious_script_metadata',
    prohibited: true,
    pattern: /(javascript:|vbscript:|data:text\/html|<script\b|onerror\s*=|onload\s*=)/i,
  },

  // --- Graphic Violence / Gore ---
  {
    flag: 'graphic_violence',
    weight: 0.88,
    label: 'extreme_gore_or_harm',
    prohibited: false,
    pattern:
      /\b(real\s*gore|gore\s*video|beheading\s*video|suicide\s*guide|bomb\s*making|torture\s*porn|extreme\s*mutilation)\b/i,
  },
  {
    flag: 'violence',
    weight: 0.35,
    label: 'moderate_violence_theme',
    prohibited: false,
    pattern: /\b(bloodshed|brutal\s*murder|massacre|slasher|cartel\s*war|graphic\s*combat)\b/i,
  },

  // --- Strong Language & Substance Use ---
  {
    flag: 'strong_language',
    weight: 0.25,
    label: 'strong_language_warning',
    prohibited: false,
    pattern: /\b(strong\s*language|explicit\s*lyrics|profanity\s*warning)\b/i,
  },
  {
    flag: 'substance_use',
    weight: 0.25,
    label: 'substance_use_warning',
    prohibited: false,
    pattern: /\b(drug\s*abuse|heavy\s*drug\s*use|narcotics\s*trafficking|meth\s*lab)\b/i,
  },
];

/**
 * Multi-signal content classifier.
 * Evaluates title, original title, synopsis, description, genres, tags, age rating,
 * content warnings, provider filter context, and canonical link.
 */
export function classifyContent(content: NormalizedContent): ClassificationResult {
  const flagsSet = new Set<ContentFlag>();
  const signals: string[] = [];
  let riskScore = 0;
  let explicitProhibited = false;

  // 1. Missing or non-meaningful metadata -> NEVER silently approve!
  if (!content.hasMinimalMetadata) {
    flagsSet.add('unknown_content');
    signals.push('missing_or_invalid_title_metadata');
    return {
      recommendedStatus: 'pending_review',
      flags: Array.from(flagsSet),
      score: 0.5,
      confidence: 0.25,
      ageRating: content.ageRating || 'UNRATED',
      reason: 'MISSING_METADATA_REQUIRES_REVIEW',
      signals,
      prohibited: false,
    };
  }

  // 2. Provider category/genre context signal
  if (
    content.providerCategoryFilter &&
    isBlockedCategoryOrFilter('', content.providerCategoryFilter)
  ) {
    flagsSet.add('adult_content');
    signals.push('prohibited_provider_category_filter');
    riskScore = Math.max(riskScore, 0.95);
    explicitProhibited = true;
  }

  for (const genreOrTag of [...content.genres, ...content.tags]) {
    if (isBlockedCategoryOrFilter(genreOrTag, genreOrTag)) {
      flagsSet.add('adult_content');
      signals.push(`prohibited_tag:${genreOrTag.toLowerCase().slice(0, 32)}`);
      riskScore = Math.max(riskScore, 0.92);
      explicitProhibited = true;
    }
  }

  // 3. Age rating signal
  if (content.ageRating === 'NC-17/18+') {
    flagsSet.add('adult_content');
    flagsSet.add('sexual_content');
    signals.push('age_rating_nc17_or_18plus');
    riskScore = Math.max(riskScore, 0.9);
    explicitProhibited = true;
  }

  // 4. Multi-field weighted analysis
  const corpus = [
    content.title,
    content.originalTitle,
    content.synopsis,
    content.description,
    content.genres.join(' '),
    content.tags.join(' '),
    content.contentWarnings.join(' '),
    content.canonicalLink,
  ].join(' ');

  let sexualCueScore = 0;
  const pendingSecondaryFlags = new Set<ContentFlag>();
  for (const rule of WEIGHTED_RULES) {
    if (rule.pattern.test(corpus)) {
      signals.push(rule.label);
      riskScore = Math.min(1, Math.max(riskScore, rule.weight) + (riskScore > 0 ? 0.08 : 0));

      const isSexualCueRule =
        rule.flag === 'sexual_content' ||
        rule.flag === 'explicit_nudity' ||
        rule.flag === 'adult_content';

      if (rule.prohibited) {
        explicitProhibited = true;
        flagsSet.add(rule.flag);
      } else if (isSexualCueRule) {
        pendingSecondaryFlags.add(rule.flag);
      } else {
        flagsSet.add(rule.flag);
      }

      if (isSexualCueRule) {
        sexualCueScore += rule.weight;
      }
    }
  }

  // Multiple secondary sexual/nudity cues combined cross the prohibited threshold
  if (sexualCueScore >= 0.8) {
    for (const f of pendingSecondaryFlags) flagsSet.add(f);
    flagsSet.add('adult_content');
    explicitProhibited = true;
    riskScore = Math.max(riskScore, 0.88);
    signals.push('combined_sexual_signals_threshold');
  }

  const flags = Array.from(flagsSet);

  // 5. Final status & confidence calculation
  if (explicitProhibited || hasProhibitedFlags(flags)) {
    const isScriptInjection = signals.includes('malicious_script_metadata');
    return {
      recommendedStatus: 'blocked',
      flags,
      score: Number(Math.max(0.85, Math.min(1, riskScore)).toFixed(3)),
      confidence: Number(Math.min(0.99, 0.82 + signals.length * 0.05).toFixed(3)),
      ageRating: content.ageRating === 'UNRATED' ? '18+' : content.ageRating,
      reason: isScriptInjection
        ? 'BLOCKED_MALICIOUS_METADATA'
        : `PROHIBITED_ADULT_CONTENT:${signals.slice(0, 3).join(',')}`,
      signals,
      prohibited: true,
    };
  }

  if (flags.includes('graphic_violence')) {
    return {
      recommendedStatus: 'blocked',
      flags,
      score: Number(Math.max(0.82, riskScore).toFixed(3)),
      confidence: 0.86,
      ageRating: content.ageRating === 'UNRATED' ? '18+' : content.ageRating,
      reason: `BLOCKED_GRAPHIC_VIOLENCE:${signals.slice(0, 3).join(',')}`,
      signals,
      prohibited: false,
    };
  }

  // Ambiguous single secondary sexual/nudity cue -> uncertain -> pending_review (fail-closed)
  if (sexualCueScore >= 0.4) {
    return {
      recommendedStatus: 'pending_review',
      flags: Array.from(new Set<ContentFlag>([...flags, 'unknown_content'])),
      score: Number(Math.max(0.55, riskScore).toFixed(3)),
      confidence: 0.48,
      ageRating: content.ageRating,
      reason: `UNCERTAIN_MATURE_SIGNALS:${signals.slice(0, 3).join(',')}`,
      signals,
      prohibited: false,
    };
  }

  // Moderate non-prohibited mature flags -> restricted (hidden under default general_safe policy)
  if (
    flags.includes('violence') ||
    flags.includes('strong_language') ||
    flags.includes('substance_use') ||
    content.ageRating === 'TV-MA' ||
    content.ageRating === 'R'
  ) {
    return {
      recommendedStatus: 'restricted',
      flags,
      score: Number(Math.max(0.35, riskScore).toFixed(3)),
      confidence: 0.78,
      ageRating: content.ageRating === 'UNRATED' ? 'R/TV-MA' : content.ageRating,
      reason: `RESTRICTED_MATURE_CONTENT:${signals.slice(0, 3).join(',') || content.ageRating}`,
      signals,
      prohibited: false,
    };
  }

  // Clean metadata with high confidence -> eligible for approval once artwork check also passes
  const richMetadataBonus =
    (content.synopsis.length > 20 ? 0.08 : 0) +
    (content.artworkUrls.length > 0 ? 0.07 : 0) +
    (content.genres.length > 0 ? 0.05 : 0);

  return {
    recommendedStatus: 'approved',
    flags: [],
    score: 0.02,
    confidence: Number(Math.min(0.96, 0.76 + richMetadataBonus).toFixed(3)),
    ageRating: content.ageRating === 'UNRATED' ? 'PG-13' : content.ageRating,
    reason: 'CLEAN_METADATA_VERIFIED',
    signals: ['clean_multi_signal_check'],
    prohibited: false,
  };
}
