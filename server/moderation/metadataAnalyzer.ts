import crypto from 'crypto';
import type { EpisodeLink, Info, Post } from '../types.ts';
import type { ModerationContentType, NormalizedContent } from './types.ts';

/**
 * Normalizes a provider link into a stable canonical form so identical content
 * from the same provider always maps to the exact same content_id.
 */
export function canonicalizeLink(rawLink: string): string {
  const trimmed = (rawLink || '').trim();
  if (!trimmed) return '';

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      parsed.hash = '';
      // Remove common tracking query parameters while preserving meaningful IDs
      const trackingParams = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref', 'fbclid'];
      for (const p of trackingParams) {
        parsed.searchParams.delete(p);
      }
      const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
      const search = parsed.searchParams.toString();
      return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${parsed.port ? `:${parsed.port}` : ''}${pathname}${search ? `?${search}` : ''}`;
    } catch {
      return trimmed.replace(/\/+$/, '');
    }
  }

  return trimmed.replace(/\/+$/, '');
}

/**
 * Generates a deterministic, stable provider-specific content identifier.
 */
export function buildContentId(providerId: string, rawLink: string): string {
  const normalizedProvider = (providerId || 'unknown').trim().toLowerCase();
  const canonical = canonicalizeLink(rawLink);
  const hash = crypto
    .createHash('sha256')
    .update(`${normalizedProvider}::${canonical}`)
    .digest('hex')
    .slice(0, 32);
  return `${normalizedProvider}:${hash}`;
}

/**
 * Produces a cross-provider duplicate detection key using IMDb/TMDB ID when present,
 * otherwise a normalized title fingerprint (stripping quality/year/release tags).
 */
export function buildDuplicateKey(input: {
  title?: string;
  originalTitle?: string;
  imdbId?: string;
  tmdbId?: string;
}): string {
  const imdb = (input.imdbId || '').trim().toLowerCase();
  if (/^tt\d{5,}$/.test(imdb)) {
    return `imdb:${imdb}`;
  }
  const tmdb = (input.tmdbId || '').trim().toLowerCase();
  if (/^\d{2,}$/.test(tmdb)) {
    return `tmdb:${tmdb}`;
  }

  const baseTitle = (input.originalTitle || input.title || '')
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(480p|720p|1080p|2160p|4k|uhd|hdr|web-?dl|webrip|bluray|brrip|hdrip|cam|hdcam|dual\s*audio|multi\s*audio|hindi|english|sub\s*indo|subtitled|dubbed|full\s*movie|download|watch\s*online|season\s*\d+|s\d+e\d+|ep\s*\d+)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (baseTitle.length < 3) {
    return '';
  }

  return `title:${crypto.createHash('sha256').update(baseTitle).digest('hex').slice(0, 20)}`;
}

export function computeMetadataHash(input: {
  title: string;
  originalTitle?: string;
  synopsis?: string;
  description?: string;
  genres?: string[];
  tags?: string[];
  ageRating?: string;
  contentWarnings?: string[];
}): string {
  const normalized = JSON.stringify({
    t: (input.title || '').trim(),
    ot: (input.originalTitle || '').trim(),
    s: (input.synopsis || '').trim().slice(0, 1000),
    d: (input.description || '').trim().slice(0, 1000),
    g: Array.isArray(input.genres)
      ? input.genres.map((x) => x.trim().toLowerCase()).filter(Boolean).sort()
      : [],
    tg: Array.isArray(input.tags)
      ? input.tags.map((x) => x.trim().toLowerCase()).filter(Boolean).sort()
      : [],
    ar: (input.ageRating || '').trim().toUpperCase(),
    cw: Array.isArray(input.contentWarnings)
      ? input.contentWarnings.map((x) => x.trim().toLowerCase()).filter(Boolean).sort()
      : [],
  });
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
}

export function computeArtworkHash(artworkUrls: string[]): string {
  const clean = Array.from(
    new Set(
      artworkUrls
        .map((u) => (u || '').trim())
        .filter(Boolean)
    )
  ).sort();
  if (clean.length === 0) return 'no-artwork';
  return crypto.createHash('sha256').update(JSON.stringify(clean)).digest('hex').slice(0, 24);
}

function normalizeStringArray(raw?: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

function hasMeaningfulTitle(title: string): boolean {
  const cleaned = title.replace(/[^a-zA-Z0-9\u00C0-\u024F\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF]/g, '');
  if (cleaned.length < 2) return false;
  if (/^(untitled|unknown|n\/a|none|null|undefined|test|sample|\d+)$/i.test(title.trim())) {
    return false;
  }
  return true;
}

function inferContentType(rawType?: string, fallback: ModerationContentType = 'post'): ModerationContentType {
  const lower = (rawType || '').toLowerCase();
  if (lower.includes('series') || lower.includes('tv') || lower.includes('show')) return 'series';
  if (lower.includes('movie') || lower.includes('film')) return 'movie';
  if (lower.includes('episode')) return 'episode';
  return fallback;
}

function extractAgeRatingFromText(text: string): string {
  if (/\b(xxx|x-?rated|adults?\s*only|18\+|18\s*plus|nc-?17)\b/i.test(text)) return 'NC-17/18+';
  if (/\b(tv-?ma)\b/i.test(text)) return 'TV-MA';
  if (/\b(rated\s*r|\br-?18\b)\b/i.test(text)) return 'R';
  if (/\b(tv-?14|pg-?13|13\+)\b/i.test(text)) return 'PG-13';
  if (/\b(tv-?pg|\bpg\b)\b/i.test(text)) return 'PG';
  if (/\b(tv-?g|all\s*ages|semua\s*umur)\b/i.test(text)) return 'G';
  return 'UNRATED';
}

export function normalizePost(
  providerId: string,
  post: Post,
  providerCategoryFilter?: string
): NormalizedContent {
  const effectiveProvider = (post.provider || providerId).trim();
  const canonicalLink = canonicalizeLink(post.link);
  const title = (post.title || '').trim();
  const primaryArtworkUrl = (post.image || '').trim();
  const artworkUrls = primaryArtworkUrl ? [primaryArtworkUrl] : [];
  const ageRating = extractAgeRatingFromText(title);

  return {
    contentId: buildContentId(effectiveProvider, canonicalLink),
    providerId: effectiveProvider.toLowerCase(),
    canonicalLink,
    contentType: 'post',
    title,
    originalTitle: title,
    synopsis: '',
    description: '',
    genres: [],
    tags: [],
    ageRating,
    contentWarnings: [],
    artworkUrls,
    primaryArtworkUrl,
    providerCategoryFilter,
    duplicateKey: buildDuplicateKey({ title }),
    metadataHash: computeMetadataHash({
      title,
      originalTitle: title,
      ageRating,
    }),
    artworkHash: computeArtworkHash(artworkUrls),
    hasMinimalMetadata: hasMeaningfulTitle(title),
  };
}

export function normalizeInfo(
  providerId: string,
  link: string,
  info: Info
): NormalizedContent {
  const effectiveProvider = providerId.trim();
  const canonicalLink = canonicalizeLink(link);
  const title = (info.title || '').trim();
  const synopsis = (info.synopsis || '').trim();
  const tags = normalizeStringArray(info.tags);
  const genres = tags; // Providers store genres inside info.tags
  const artworkUrls = Array.from(
    new Set(
      [
        info.poster,
        info.image,
        ...(Array.isArray(info.linkList)
          ? info.linkList.flatMap((g) =>
              Array.isArray(g.directLinks)
                ? g.directLinks.map((d) => d.image || '')
                : []
            )
          : []),
      ]
        .filter((u): u is string => typeof u === 'string' && Boolean(u.trim()))
        .map((u) => u.trim())
    )
  ).slice(0, 8);

  const primaryArtworkUrl = (info.poster || info.image || artworkUrls[0] || '').trim();
  const rawRating = (info.rating || '').trim();
  const rawAgeText = `${rawRating} ${title} ${synopsis} ${tags.join(' ')}`;
  const ageRating = /^r$/i.test(rawRating) ? 'R' : extractAgeRatingFromText(rawAgeText);

  const episodeDescriptions = Array.isArray(info.linkList)
    ? info.linkList
        .flatMap((g) => [
          g.title || '',
          ...(Array.isArray(g.directLinks)
            ? g.directLinks.map((d) => `${d.title || ''} ${d.description || ''}`)
            : []),
        ])
        .join(' ')
        .slice(0, 1200)
    : '';

  return {
    contentId: buildContentId(effectiveProvider, canonicalLink),
    providerId: effectiveProvider.toLowerCase(),
    canonicalLink,
    contentType: inferContentType(info.type, 'movie'),
    title,
    originalTitle: title,
    synopsis,
    description: episodeDescriptions,
    genres,
    tags,
    ageRating,
    contentWarnings: [],
    artworkUrls,
    primaryArtworkUrl,
    duplicateKey: buildDuplicateKey({
      title,
      imdbId: info.imdbId,
      tmdbId: info.tmdbId,
    }),
    metadataHash: computeMetadataHash({
      title,
      originalTitle: title,
      synopsis,
      description: episodeDescriptions,
      genres,
      tags,
      ageRating,
    }),
    artworkHash: computeArtworkHash(artworkUrls),
    hasMinimalMetadata: hasMeaningfulTitle(title),
  };
}

export function normalizeEpisode(
  providerId: string,
  episode: EpisodeLink
): NormalizedContent {
  const effectiveProvider = providerId.trim();
  const canonicalLink = canonicalizeLink(episode.link);
  const title = (episode.title || '').trim();
  const description = (episode.description || '').trim();
  const primaryArtworkUrl = (episode.image || '').trim();
  const artworkUrls = primaryArtworkUrl ? [primaryArtworkUrl] : [];
  const ageRating = extractAgeRatingFromText(`${title} ${description}`);

  return {
    contentId: buildContentId(effectiveProvider, canonicalLink),
    providerId: effectiveProvider.toLowerCase(),
    canonicalLink,
    contentType: 'episode',
    title,
    originalTitle: title,
    synopsis: description,
    description,
    genres: [],
    tags: [],
    ageRating,
    contentWarnings: [],
    artworkUrls,
    primaryArtworkUrl,
    duplicateKey: '',
    metadataHash: computeMetadataHash({
      title,
      description,
      ageRating,
    }),
    artworkHash: computeArtworkHash(artworkUrls),
    hasMinimalMetadata: hasMeaningfulTitle(title),
  };
}
