import type { Info, Post } from '../types/valora';

export type YearFilterValue = 'all' | '2026' | '2025' | '2024' | '2020-2023' | 'classic';
export type QualityOption = '4K' | 'HD';
export type ImdbRangeValue = 'all' | '8+' | '7-7.9' | '6-6.9' | 'under-6';

export interface SearchFilterState {
  year: YearFilterValue;
  qualities: QualityOption[];
  imdbRange: ImdbRangeValue;
}

export const DEFAULT_SEARCH_FILTERS: SearchFilterState = {
  year: 'all',
  qualities: [],
  imdbRange: 'all',
};

export interface ExtractedPostSignals {
  year?: number;
  qualities: QualityOption[];
  imdbRating?: number;
}

const MAX_VALID_YEAR = 2029;
const MIN_VALID_YEAR = 1950;

const FOUR_K_PATTERN =
  /\b(4k|2160p|uhd|ultra\s*hd|hdr10\+?|dolby\s*vision|remux)\b/i;
const HD_PATTERN =
  /\b(1080p|720p|fhd|full\s*hd|hd|hdrip|hdtc|web-dl|webrip|bluray|blu-ray|bdrip|brrip)\b/i;

export function extractYearFromText(text?: string): number | undefined {
  if (!text) return undefined;

  // Prioritize explicit release years in parentheses or brackets, e.g. "(2026)" or "[2024]"
  const bracketMatches = text.match(/[\[(](19[5-9]\d|20[0-2]\d)[\])]/g);
  if (bracketMatches && bracketMatches.length > 0) {
    const last = bracketMatches[bracketMatches.length - 1];
    const num = Number(last.slice(1, 5));
    if (num >= MIN_VALID_YEAR && num <= MAX_VALID_YEAR) {
      return num;
    }
  }

  // Fallback to standalone 4-digit year token not attached to resolution (e.g. avoid 2160p / 1080p)
  const standaloneMatches = text.match(/(?:^|[^0-9a-zA-Z])(19[5-9]\d|20[0-2]\d)(?=$|[^0-9pP])/g);
  if (standaloneMatches && standaloneMatches.length > 0) {
    for (let i = standaloneMatches.length - 1; i >= 0; i--) {
      const digits = standaloneMatches[i].match(/(19[5-9]\d|20[0-2]\d)/);
      if (digits) {
        const num = Number(digits[1]);
        if (num >= MIN_VALID_YEAR && num <= MAX_VALID_YEAR) {
          return num;
        }
      }
    }
  }

  return undefined;
}

export function extractImdbRating(text?: string): number | undefined {
  if (!text) return undefined;
  const trimmed = text.trim();
  if (!trimmed) return undefined;

  // Direct numeric rating (typically from Info.rating, e.g. "7.8", "8.4/10", "IMDb 7.6")
  const directNumeric = trimmed.match(/^(?:imdb\s*[:\-]?\s*)?(\d(?:\.\d{1,2})?|10(?:\.0)?)(?:\s*\/\s*10)?$/i);
  if (directNumeric) {
    const val = Number(directNumeric[1]);
    if (Number.isFinite(val) && val > 0 && val <= 10) {
      return Math.round(val * 10) / 10;
    }
  }

  // Embedded IMDb/rating pattern inside a longer title/synopsis
  const embedded = trimmed.match(
    /(?:imdb\s*(?:rating)?\s*[:\-]?\s*(\d(?:\.\d)?|10(?:\.0)?)|(\d(?:\.\d)?|10(?:\.0)?)\s*\/\s*10)/i
  );
  if (embedded) {
    const raw = embedded[1] ?? embedded[2];
    const val = Number(raw);
    if (Number.isFinite(val) && val > 0 && val <= 10) {
      return Math.round(val * 10) / 10;
    }
  }

  return undefined;
}

export function extractPostSignals(post: Post, meta?: Info): ExtractedPostSignals {
  const qualityCorpus = [
    post.title,
    post.link,
    meta?.title ?? '',
    ...(meta?.tags ?? []),
    ...(meta?.linkList ?? []).flatMap((item) => [item.title, item.quality ?? '']),
  ].join(' ');

  const qualities: QualityOption[] = [];
  if (FOUR_K_PATTERN.test(qualityCorpus)) {
    qualities.push('4K');
  }
  if (HD_PATTERN.test(qualityCorpus)) {
    qualities.push('HD');
  }

  const year =
    extractYearFromText(post.title) ??
    extractYearFromText(meta?.title) ??
    extractYearFromText(post.link);

  const imdbRating =
    extractImdbRating(meta?.rating) ??
    extractImdbRating(post.title);

  return {
    year,
    qualities,
    imdbRating,
  };
}

export function matchesSearchFilters(
  signals: ExtractedPostSignals,
  filters: SearchFilterState
): boolean {
  // 1. Year filter
  if (filters.year !== 'all') {
    if (signals.year === undefined) return false;
    switch (filters.year) {
      case '2026':
        if (signals.year !== 2026) return false;
        break;
      case '2025':
        if (signals.year !== 2025) return false;
        break;
      case '2024':
        if (signals.year !== 2024) return false;
        break;
      case '2020-2023':
        if (signals.year < 2020 || signals.year > 2023) return false;
        break;
      case 'classic':
        if (signals.year >= 2020) return false;
        break;
    }
  }

  // 2. Quality filter (OR across selected chips: e.g. 4K or HD)
  if (filters.qualities.length > 0) {
    const matchesQuality = filters.qualities.some((q) => signals.qualities.includes(q));
    if (!matchesQuality) return false;
  }

  // 3. IMDb rating range filter
  if (filters.imdbRange !== 'all') {
    if (signals.imdbRating === undefined) return false;
    switch (filters.imdbRange) {
      case '8+':
        if (signals.imdbRating < 8.0) return false;
        break;
      case '7-7.9':
        if (signals.imdbRating < 7.0 || signals.imdbRating >= 8.0) return false;
        break;
      case '6-6.9':
        if (signals.imdbRating < 6.0 || signals.imdbRating >= 7.0) return false;
        break;
      case 'under-6':
        if (signals.imdbRating >= 6.0) return false;
        break;
    }
  }

  return true;
}

export function countActiveFilters(filters: SearchFilterState): number {
  let count = 0;
  if (filters.year !== 'all') count += 1;
  count += filters.qualities.length;
  if (filters.imdbRange !== 'all') count += 1;
  return count;
}

export function formatPostSignalSubtitle(
  signals: ExtractedPostSignals,
  fallback?: string
): string | undefined {
  const parts: string[] = [];
  if (signals.year) {
    parts.push(String(signals.year));
  }
  if (signals.qualities.length > 0) {
    parts.push(signals.qualities.join(' / '));
  }
  if (signals.imdbRating !== undefined) {
    parts.push(`IMDb ${signals.imdbRating.toFixed(1)}`);
  }
  if (parts.length === 0) return fallback;
  return parts.join(' · ');
}
