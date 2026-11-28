import type { AudiencePolicy, ContentFlag, ModerationStatus } from './types.ts';

export const POLICY_VERSION = '2026-11-strict-v2';

/**
 * Flags that are unconditionally prohibited on Valora Film / Simply.
 * Admin overrides can NEVER unlock content carrying any of these flags.
 */
export const PROHIBITED_FLAGS: ReadonlySet<ContentFlag> = new Set<ContentFlag>([
  'sexual_content',
  'explicit_nudity',
  'adult_content',
]);

/**
 * Category / genre titles or provider filter slugs that explicitly denote
 * adult, 18+, erotic, or NSFW sections and must be stripped from public menus
 * and blocked at the API boundary.
 */
const BLOCKED_CATEGORY_PATTERNS: RegExp[] = [
  /\b(18\+|18\s*plus|adults?\s*only|adult|erotic|erotica|porn|porno|xxx|nsfw|hentai|jav|softcore|hardcore|b[-\s]*grade|uncut\s*18|hot\s*web\s*series|desi\s*hot|semi\s*film|semi\s*barat|semi\s*korea|semi\s*jepang|bokep|dewasa|khusus\s*dewasa|nc[-\s]*17|x[-\s]*rated)\b/i,
  /\b(ullu|kooku|primeshots|hotshots|nuefliks|moodx|voovi|besharams|feneo|rabbit\s*movies|hunters?\s*app|fliz\s*movies|cineprime|boommovies|kangan|hitprime|wow\s*originals)\b/i,
  /\/(18-?plus|adult|erotic|erotica|xxx|porn|nsfw|hentai|semi|bokep|b-?grade|hot-?web-?series|ullu|kooku)\b/i,
];

export function hasProhibitedFlags(flags: readonly ContentFlag[]): boolean {
  return flags.some((flag) => PROHIBITED_FLAGS.has(flag));
}

export function parseContentFlags(raw: string | ContentFlag[] | null | undefined): ContentFlag[] {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ContentFlag[]) : [];
  } catch {
    return [];
  }
}

/**
 * Strict fail-closed public visibility policy.
 * - `approved` (with zero prohibited flags): eligible for public display.
 * - `restricted`: only eligible if audiencePolicy === 'allow_restricted' AND zero prohibited flags.
 * - `pending_review`, `blocked`, `needs_recheck`, or unknown: NEVER displayable publicly.
 */
export function isPubliclyDisplayable(
  status: ModerationStatus | null | undefined,
  flags: readonly ContentFlag[],
  audiencePolicy: AudiencePolicy = 'general_safe'
): boolean {
  if (!status) return false;
  if (hasProhibitedFlags(flags)) return false;

  if (status === 'approved') {
    return true;
  }

  if (status === 'restricted') {
    return audiencePolicy === 'allow_restricted';
  }

  return false;
}

/**
 * Enforces immutable safety policy on admin overrides:
 * Admins may approve pending/needs_recheck/restricted items that are clean or non-prohibited,
 * but may NEVER approve content flagged with prohibited adult/sexual/nudity violations.
 */
export function canAdminApproveContent(params: {
  flags: readonly ContentFlag[];
  reason?: string | null;
}): { allowed: boolean; denialReason?: string } {
  if (hasProhibitedFlags(params.flags)) {
    return {
      allowed: false,
      denialReason:
        'Kebijakan keamanan permanen melarang persetujuan konten yang memiliki flag dewasa/seksual/eksplisit.',
    };
  }
  if (params.reason && /PROHIBITED_ADULT|EXPLICIT_NUDITY|SEXUAL_CONTENT/i.test(params.reason)) {
    return {
      allowed: false,
      denialReason:
        'Konten yang diblokir karena pelanggaran konten dewasa/seksual tidak dapat dibuka kembali oleh override admin.',
    };
  }
  return { allowed: true };
}

export function isBlockedCategoryOrFilter(title?: string, filter?: string): boolean {
  const combined = `${title || ''} ${filter || ''}`.trim();
  if (!combined) return false;
  return BLOCKED_CATEGORY_PATTERNS.some((pattern) => pattern.test(combined));
}

export function isBlockedSearchQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  return BLOCKED_CATEGORY_PATTERNS.some((pattern) => pattern.test(trimmed));
}
