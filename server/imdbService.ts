import { getDohAwareAxios } from './dnsResolver.ts';
import { TtlCache } from './security.ts';
import type { Info, Post } from './types.ts';

export const IMDB_ID_STRICT_REGEX = /^tt\d{5,12}$/i;
const IMDB_ID_INLINE_REGEX = /(?:^|[^a-z0-9])(tt\d{5,12})(?:[^0-9]|$)/i;
const CINEMETA_BASE_URL = 'https://v3-cinemeta.strem.io';
const CINEMETA_TIMEOUT_MS = 7500;

export interface CinemetaTitleMeta {
  imdb_id: string;
  name: string;
  type: 'movie' | 'series';
  year?: string;
  releaseInfo?: string;
  description?: string;
  background?: string;
  poster?: string;
  logo?: string;
  genre?: string[];
  genres?: string[];
  cast?: string[];
  imdbRating?: string;
  moviedb_id?: number;
}

interface CinemetaSearchItem {
  id?: string;
  imdb_id?: string;
  name?: string;
  type?: string;
  releaseInfo?: string;
  year?: string | number;
}

interface ProviderCinemetaCacheEntry {
  imdb_id?: string;
  name?: string;
  type?: string;
  moviedb_id?: number;
}

const cinemetaByIdCache = new TtlCache<CinemetaTitleMeta | null>(6 * 60 * 60 * 1000, 500);
const titleSearchImdbCache = new TtlCache<string | null>(12 * 60 * 60 * 1000, 600);

export function normalizeImdbId(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toLowerCase();
  return IMDB_ID_STRICT_REGEX.test(trimmed) ? trimmed : undefined;
}

export function extractImdbIdFromText(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  let candidate = raw;
  try {
    if (candidate.includes('%')) {
      candidate = decodeURIComponent(candidate);
    }
  } catch {
    // Keep raw text if malformed URI encoding
  }
  const direct = normalizeImdbId(candidate);
  if (direct) return direct;
  const match = candidate.match(IMDB_ID_INLINE_REGEX);
  return match?.[1] ? match[1].toLowerCase() : undefined;
}

function normalizeComparableTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanProviderTitleForLookup(rawTitle: string): {
  title: string;
  year?: string;
} {
  let text = rawTitle.trim();
  const yearMatch = text.match(/\b((?:19|20)\d{2})\b/);
  const year = yearMatch?.[1];

  // Truncate from season/episode/release markers onward so trailing platform tags don't pollute title
  text = text
    .replace(/\{[^}]*\}.*$/g, ' ')
    .replace(/\[[^\]]*\].*$/g, ' ')
    .replace(/\(\s*(?:season|musim)\b[^)]*\).*$/i, ' ')
    .replace(/\(\s*s0*\d{1,2}\b[^)]*\).*$/i, ' ')
    .replace(/\b(?:season|musim)\s*:?\s*\d{1,2}(?:\s*[-–&]\s*(?:season\s*)?\d{1,2})?.*$/i, ' ')
    .replace(/\b(?:s\d{1,2}(?:e\d{1,3})?(?:\s*[-–]\s*s?\d{1,2})?)\b.*$/i, ' ')
    .replace(/\(\s*(?:19|20)\d{2}(?:\s*[-–]\s*(?:(?:19|20)\d{2}|present)?)?\s*\).*$/gi, ' ')
    .replace(
      /\((?:[^)]*(?:\d{3,4}p|web|bluray|hdrip|hindi|dual|english|sub|dub|complete|original)[^)]*)\).*$/gi,
      ' '
    )
    .replace(
      /\b(?:disney\+?|netflix|amazon\s+prime|prime\s*video|apple\s*tv\+?|paramount\+?|hbo\s*max|hotstar|hulu|peacock|sony\s*liv|zee5|jiocinema)\b.*$/i,
      ' '
    )
    .replace(
      /\b(?:480p|720p|1080p|2160p|4k|uhd|hdr|web[-.\s]?dl|webrip|bluray|brrip|hdrip|dvdrip|hdts|camrip|x264|x265|hevc|10bit|dual\s+audio|multi\s+audio|hindi\s+dubbed|english|esub|msubs|web\s+series|complete|uncut|extended|director'?s\s+cut|full\s+movie|download)\b.*$/i,
      ' '
    )
    .replace(/\b(?:19|20)\d{2}\b.*$/, ' ')
    .replace(/[:|\-–—]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    title: text || rawTitle.trim(),
    year,
  };
}

export function deriveTitleFromLinkSlug(link?: string): string {
  if (!link || typeof link !== 'string') return '';
  let pathPart = link.trim();
  try {
    if (/^https?:\/\//i.test(pathPart)) {
      pathPart = new URL(pathPart).pathname;
    }
  } catch {
    // Keep raw path
  }
  const segments = pathPart.split('/').filter(Boolean);
  const slug = segments[segments.length - 1] || '';
  if (!slug || /^tt\d+$/i.test(slug)) return '';
  const spaced = slug
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/^(?:download|watch|movies?|series|tv|film|title)-/i, '')
    .replace(/[-_+]+/g, ' ')
    .trim();
  return cleanProviderTitleForLookup(spaced).title;
}

function lookupInGlobalCinemetaCache(info: Info): string | undefined {
  const g = globalThis as typeof globalThis & {
    __vegaCinemetaCache__?: Record<string, ProviderCinemetaCacheEntry | Promise<unknown>>;
  };
  const cache = g.__vegaCinemetaCache__;
  if (!cache || typeof cache !== 'object') return undefined;

  const targetTmdb = info.tmdbId ? String(info.tmdbId).trim() : '';
  const targetTitle = info.title ? normalizeComparableTitle(info.title) : '';
  const targetType = info.type?.toLowerCase().includes('series') ? 'series' : undefined;

  let titleMatchImdb: string | undefined;

  for (const [key, value] of Object.entries(cache)) {
    if (!value || typeof value !== 'object' || typeof (value as Promise<unknown>).then === 'function') {
      continue;
    }
    const entry = value as ProviderCinemetaCacheEntry;
    const entryImdb = normalizeImdbId(entry.imdb_id || key);
    if (!entryImdb) continue;

    if (targetTmdb && entry.moviedb_id !== undefined && String(entry.moviedb_id) === targetTmdb) {
      return entryImdb;
    }

    if (targetTitle && typeof entry.name === 'string') {
      const entryTitle = normalizeComparableTitle(entry.name);
      if (entryTitle && entryTitle === targetTitle) {
        if (!targetType || entry.type === targetType) {
          return entryImdb;
        }
        if (!titleMatchImdb) {
          titleMatchImdb = entryImdb;
        }
      }
    }
  }

  return titleMatchImdb;
}

/**
 * Extracts an IMDb ID (tt1234567) directly from provider metadata without extra network calls.
 * Handles direct imdbId fields, Metahub poster/background/logo URLs, episodesLink cinemeta hashes,
 * source links, and the provider runtime's in-memory Cinemeta cache.
 */
export function extractImdbIdFromInfo(info: Info, sourceLink?: string): string | undefined {
  const directCandidates: Array<string | undefined> = [
    info.imdbId,
    info.poster,
    info.image,
    info.logo,
    info.webUrl,
    sourceLink,
  ];

  for (const candidate of directCandidates) {
    const found = extractImdbIdFromText(candidate);
    if (found) return found;
  }

  if (Array.isArray(info.linkList)) {
    for (const item of info.linkList) {
      const fromEpisodes = extractImdbIdFromText(item.episodesLink);
      if (fromEpisodes) return fromEpisodes;
      if (Array.isArray(item.directLinks)) {
        for (const dl of item.directLinks) {
          const fromDirect = extractImdbIdFromText(dl.link);
          if (fromDirect) return fromDirect;
        }
      }
    }
  }

  return lookupInGlobalCinemetaCache(info);
}

function extractYearFromReleaseInfo(releaseInfo?: string, year?: string | number): string | undefined {
  if (year !== undefined && year !== null) {
    const m = String(year).match(/\b((?:19|20)\d{2})\b/);
    if (m?.[1]) return m[1];
  }
  if (releaseInfo) {
    const m = releaseInfo.match(/\b((?:19|20)\d{2})\b/);
    if (m?.[1]) return m[1];
  }
  return undefined;
}

function tokenOverlapRatio(a: string, b: string): number {
  const tokensA = new Set(a.split(' ').filter((t) => t.length >= 2));
  const tokensB = new Set(b.split(' ').filter((t) => t.length >= 2));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let shared = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) shared += 1;
  }
  return shared / Math.max(tokensA.size, tokensB.size);
}

/**
 * Looks up a missing IMDb ID via Cinemeta's public catalog search API using cleaned title + year.
 * Only returns high-confidence matches to avoid assigning an incorrect IMDb ID.
 */
export async function lookupImdbIdByTitle(
  rawTitle: string,
  rawType?: string
): Promise<string | undefined> {
  const { title, year } = cleanProviderTitleForLookup(rawTitle);
  const normalizedTarget = normalizeComparableTitle(title);
  if (!normalizedTarget || normalizedTarget.length < 2) return undefined;

  const isSeriesHint = Boolean(
    rawType?.toLowerCase().includes('series') ||
      rawType?.toLowerCase().includes('tv') ||
      /\b(?:season|musim|s\d{1,2})\b/i.test(rawTitle)
  );
  const preferredOrder: Array<'movie' | 'series'> = isSeriesHint
    ? ['series', 'movie']
    : ['movie', 'series'];

  const cacheKey = `${preferredOrder[0]}:${normalizedTarget}:${year || ''}`;
  const cached = titleSearchImdbCache.get(cacheKey);
  if (cached !== undefined) {
    return cached || undefined;
  }

  const axios = getDohAwareAxios();
  let bestId: string | undefined;
  let bestScore = 0;

  for (const mediaType of preferredOrder) {
    try {
      const url = `${CINEMETA_BASE_URL}/catalog/${mediaType}/top/search=${encodeURIComponent(title)}.json`;
      const response = await axios.get<{ metas?: CinemetaSearchItem[] }>(url, {
        timeout: CINEMETA_TIMEOUT_MS,
        headers: { Accept: 'application/json' },
      });
      const metas = Array.isArray(response.data?.metas) ? response.data.metas : [];

      for (const item of metas.slice(0, 12)) {
        const candidateId = normalizeImdbId(item.imdb_id || item.id);
        if (!candidateId || !item.name) continue;

        const candidateTitle = normalizeComparableTitle(item.name);
        if (!candidateTitle) continue;

        let score = 0;
        if (candidateTitle === normalizedTarget) {
          score += 85;
        } else if (
          candidateTitle.startsWith(normalizedTarget + ' ') ||
          normalizedTarget.startsWith(candidateTitle + ' ')
        ) {
          score += 62;
        } else {
          const overlap = tokenOverlapRatio(normalizedTarget, candidateTitle);
          if (overlap >= 0.85) {
            score += Math.round(overlap * 75);
          } else {
            continue;
          }
        }

        const itemYear = extractYearFromReleaseInfo(item.releaseInfo, item.year);
        if (year && itemYear) {
          if (itemYear === year) score += 20;
          else if (Math.abs(Number(itemYear) - Number(year)) <= 1) score += 8;
          else score -= 20;
        }

        if (mediaType === preferredOrder[0]) {
          score += 5;
        }

        if (score > bestScore) {
          bestScore = score;
          bestId = candidateId;
        }
      }

      if (bestScore >= 95) break;
    } catch {
      // Non-fatal: Cinemeta lookup is best-effort enrichment
    }
  }

  const accepted = bestScore >= 75 ? bestId : undefined;
  titleSearchImdbCache.set(cacheKey, accepted ?? null);
  return accepted;
}

/**
 * Fetches canonical IMDb metadata (title, year, type, poster, synopsis) from Cinemeta by IMDb ID.
 */
export async function fetchCinemetaByImdbId(rawImdbId: string): Promise<CinemetaTitleMeta | null> {
  const imdbId = normalizeImdbId(rawImdbId);
  if (!imdbId) return null;

  const cached = cinemetaByIdCache.get(imdbId);
  if (cached !== undefined) {
    return cached;
  }

  const axios = getDohAwareAxios();
  const types: Array<'movie' | 'series'> = ['movie', 'series'];

  const results = await Promise.allSettled(
    types.map(async (mediaType) => {
      const url = `${CINEMETA_BASE_URL}/meta/${mediaType}/${imdbId}.json`;
      const res = await axios.get<{ meta?: Record<string, unknown> }>(url, {
        timeout: CINEMETA_TIMEOUT_MS,
        headers: { Accept: 'application/json' },
      });
      const meta = res.data?.meta;
      if (!meta || typeof meta !== 'object') return null;

      const returnedId = normalizeImdbId(
        typeof meta.imdb_id === 'string'
          ? meta.imdb_id
          : typeof meta.id === 'string'
            ? meta.id
            : undefined
      );
      const name = typeof meta.name === 'string' ? meta.name.trim() : '';
      if (!name || returnedId !== imdbId) return null;

      const resolvedType: 'movie' | 'series' =
        meta.type === 'series' ? 'series' : mediaType;
      const year = extractYearFromReleaseInfo(
        typeof meta.releaseInfo === 'string' ? meta.releaseInfo : undefined,
        typeof meta.year === 'string' || typeof meta.year === 'number' ? meta.year : undefined
      );

      const genres = Array.isArray(meta.genres)
        ? meta.genres.filter((g): g is string => typeof g === 'string')
        : Array.isArray(meta.genre)
          ? meta.genre.filter((g): g is string => typeof g === 'string')
          : undefined;

      const cast = Array.isArray(meta.cast)
        ? meta.cast.filter((c): c is string => typeof c === 'string')
        : undefined;

      const poster = typeof meta.poster === 'string' && meta.poster.trim() ? meta.poster.trim() : undefined;
      const background =
        typeof meta.background === 'string' && meta.background.trim()
          ? meta.background.trim()
          : undefined;
      const logo = typeof meta.logo === 'string' && meta.logo.trim() ? meta.logo.trim() : undefined;
      const hasVideos = Array.isArray(meta.videos) && meta.videos.length > 0;

      let completenessScore = 0;
      if (poster) completenessScore += 30;
      if (background) completenessScore += 20;
      if (logo) completenessScore += 10;
      if (cast && cast.length > 0) completenessScore += 15;
      if (genres && genres.length > 0) completenessScore += 15;
      if (hasVideos) completenessScore += 25;
      if (meta.type === mediaType) completenessScore += 10;

      const record: CinemetaTitleMeta = {
        imdb_id: imdbId,
        name,
        type: resolvedType,
        year,
        releaseInfo: typeof meta.releaseInfo === 'string' ? meta.releaseInfo : undefined,
        description: typeof meta.description === 'string' ? meta.description : undefined,
        background,
        poster,
        logo,
        genre: genres,
        genres,
        cast,
        imdbRating:
          typeof meta.imdbRating === 'string' || typeof meta.imdbRating === 'number'
            ? String(meta.imdbRating)
            : undefined,
        moviedb_id: typeof meta.moviedb_id === 'number' ? meta.moviedb_id : undefined,
      };
      return { record, completenessScore };
    })
  );

  let best: { record: CinemetaTitleMeta; completenessScore: number } | null = null;
  for (const outcome of results) {
    if (outcome.status === 'fulfilled' && outcome.value) {
      if (!best || outcome.value.completenessScore > best.completenessScore) {
        best = outcome.value;
      }
    }
  }

  if (best) {
    cinemetaByIdCache.set(imdbId, best.record);
    return best.record;
  }

  cinemetaByIdCache.set(imdbId, null, 5 * 60 * 1000);
  return null;
}

/**
 * Scores how closely a provider search result matches an IMDb/Cinemeta target title.
 */
export function scoreProviderPostMatch(
  post: Post,
  target: { title: string; year?: string; type: 'movie' | 'series' }
): number {
  const cleanedPost = cleanProviderTitleForLookup(post.title);
  const normPost = normalizeComparableTitle(cleanedPost.title);
  const normRawPost = normalizeComparableTitle(post.title);
  const normTarget = normalizeComparableTitle(target.title);

  if (!normPost || !normTarget) return 0;

  let score = 0;
  if (normPost === normTarget) {
    score += 80;
  } else if (normRawPost.startsWith(normTarget + ' ') || normPost.startsWith(normTarget + ' ')) {
    score += 65;
  } else if (normRawPost.includes(normTarget)) {
    score += 55;
  } else {
    const overlap = tokenOverlapRatio(normTarget, normPost);
    if (overlap >= 0.7) {
      score += Math.round(overlap * 60);
    } else {
      return 0;
    }
  }

  if (target.year && cleanedPost.year) {
    if (cleanedPost.year === target.year) {
      score += 20;
    } else if (Math.abs(Number(cleanedPost.year) - Number(target.year)) <= 1) {
      score += 8;
    } else {
      score -= 15;
    }
  }

  const looksLikeSeries = /\b(?:season|musim|s\d{1,2}\s*e\d|complete\s+series|web\s+series)\b/i.test(
    post.title
  );
  if (target.type === 'series' && looksLikeSeries) {
    score += 10;
  } else if (target.type === 'movie' && looksLikeSeries) {
    score -= 15;
  }

  return score;
}

export function buildFallbackInfoFromCinemeta(cinemeta: CinemetaTitleMeta): Info {
  return {
    title: cinemeta.name,
    image: cinemeta.background || cinemeta.poster || '',
    poster: cinemeta.poster || '',
    logo: cinemeta.logo || '',
    synopsis: cinemeta.description || '',
    imdbId: cinemeta.imdb_id,
    tmdbId: cinemeta.moviedb_id !== undefined ? String(cinemeta.moviedb_id) : undefined,
    type: cinemeta.type,
    tags: cinemeta.genres || cinemeta.genre,
    cast: cinemeta.cast,
    rating: cinemeta.imdbRating,
    linkList: [],
  };
}
