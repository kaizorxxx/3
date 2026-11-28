import { isSafeExternalUrl } from '../security.ts';
import type { ArtworkScanVerdict, ContentFlag } from './types.ts';

const BLOCKED_IMAGE_HOST_OR_PATH_PATTERNS: RegExp[] = [
  /(pornhub|xvideos|xnxx|redtube|xhamster|brazzers|chaturbate|stripchat|onlyfans|hentaihaven|javhd|ullu|kooku|primeshots|hotshots|nuefliks|moodx|voovi)/i,
  /\/(xxx|porn|nsfw|hentai|bokep|adult-only|18-?plus|erotic|erotica|b-?grade|hot-?web-?series|semi)(\/|-|\?|$)/i,
];

const ALLOWED_IMAGE_MIME_PREFIXES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
];

const MAX_ARTWORK_SAMPLE_BYTES = 64 * 1024;
const MAX_REDIRECT_HOPS = 4;

function sniffImageMagicBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = Buffer.from(bytes.slice(8, 12)).toString('ascii').toLowerCase();
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return 'image/avif';
    }
  }
  return null;
}

function isDisguisedTextOrSvg(bytes: Uint8Array): boolean {
  const sample = Buffer.from(bytes.slice(0, Math.min(bytes.length, 256)))
    .toString('utf8')
    .trimStart()
    .toLowerCase();
  return (
    sample.startsWith('<!doctype') ||
    sample.startsWith('<html') ||
    sample.startsWith('<svg') ||
    sample.startsWith('<?xml') ||
    sample.includes('<script')
  );
}

async function scanSingleArtworkUrl(
  imageUrl: string,
  signal: AbortSignal
): Promise<{
  safe: boolean;
  prohibited?: boolean;
  flags: ContentFlag[];
  reason: string | null;
  errored?: boolean;
}> {
  if (!imageUrl) {
    return { safe: true, flags: [], reason: null };
  }

  if (!isSafeExternalUrl(imageUrl)) {
    return {
      safe: false,
      flags: ['unknown_content'],
      reason: 'BLOCKED_UNSAFE_IMAGE_URL',
    };
  }

  for (const pattern of BLOCKED_IMAGE_HOST_OR_PATH_PATTERNS) {
    if (pattern.test(imageUrl)) {
      return {
        safe: false,
        prohibited: true,
        flags: ['adult_content', 'explicit_nudity'],
        reason: 'PROHIBITED_ADULT_ARTWORK_SOURCE',
      };
    }
  }

  let currentUrl = imageUrl;
  let response: globalThis.Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    if (!isSafeExternalUrl(currentUrl)) {
      return {
        safe: false,
        flags: ['unknown_content'],
        reason: 'BLOCKED_UNSAFE_IMAGE_REDIRECT',
      };
    }

    const res = await fetch(currentUrl, {
      method: 'GET',
      headers: {
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.1',
        Range: `bytes=0-${MAX_ARTWORK_SAMPLE_BYTES - 1}`,
        'User-Agent': 'Mozilla/5.0 (compatible; ValoraModerationWorker/2.0)',
      },
      redirect: 'manual',
      signal,
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      try {
        await res.body?.cancel();
      } catch {
        // Ignore cancel errors
      }
      if (!loc) {
        return {
          safe: false,
          flags: ['unknown_content'],
          reason: 'ARTWORK_BROKEN_REDIRECT',
          errored: true,
        };
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    response = res;
    break;
  }

  if (!response) {
    return {
      safe: false,
      flags: ['unknown_content'],
      reason: 'ARTWORK_TOO_MANY_REDIRECTS',
      errored: true,
    };
  }

  if (!response.ok && response.status !== 206) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore
    }
    if (response.status === 404 || response.status === 410) {
      return {
        safe: true,
        flags: [],
        reason: 'ARTWORK_NOT_FOUND_SAFE_FALLBACK',
      };
    }
    return {
      safe: false,
      flags: ['unknown_content'],
      reason: `ARTWORK_HTTP_${response.status}`,
      errored: true,
    };
  }

  const contentType = (response.headers.get('content-type') || '')
    .toLowerCase()
    .split(';')[0]
    .trim();

  if (
    contentType.includes('svg') ||
    contentType.includes('html') ||
    contentType.includes('javascript')
  ) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore
    }
    return {
      safe: false,
      flags: ['unknown_content'],
      reason: 'BLOCKED_ACTIVE_IMAGE_MIME',
    };
  }

  const chunks: Uint8Array[] = [];
  let collected = 0;

  if (response.body) {
    const reader = response.body.getReader();
    try {
      while (collected < MAX_ARTWORK_SAMPLE_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          collected += value.length;
        }
      }
    } finally {
      try {
        await reader.cancel();
      } catch {
        // Ignore
      }
    }
  }

  const sample = Buffer.concat(chunks);
  if (sample.length === 0) {
    return { safe: true, flags: [], reason: 'ARTWORK_EMPTY_SAFE_FALLBACK' };
  }

  if (isDisguisedTextOrSvg(sample)) {
    return {
      safe: false,
      flags: ['unknown_content'],
      reason: 'BLOCKED_DISGUISED_HTML_OR_SVG',
    };
  }

  const sniffedMime = sniffImageMagicBytes(sample);
  const mimeAllowed =
    ALLOWED_IMAGE_MIME_PREFIXES.includes(contentType) ||
    (sniffedMime !== null && ALLOWED_IMAGE_MIME_PREFIXES.includes(sniffedMime));

  if (!mimeAllowed) {
    return {
      safe: false,
      flags: ['unknown_content'],
      reason: 'BLOCKED_INVALID_IMAGE_SIGNATURE',
    };
  }

  return { safe: true, flags: [], reason: null };
}

/**
 * Asynchronous artwork moderation scanner executed strictly in the background worker.
 * Inspects posters, backdrops, thumbnails, and episode artwork safely (SSRF-hardened).
 */
export async function defaultArtworkModerationScanner(
  artworkUrls: string[],
  signal: AbortSignal
): Promise<ArtworkScanVerdict> {
  const uniqueUrls = Array.from(new Set(artworkUrls.filter(Boolean))).slice(0, 4);
  if (uniqueUrls.length === 0) {
    return {
      safe: true,
      flags: [],
      reason: null,
      scannedUrls: 0,
    };
  }

  let scannedUrls = 0;
  for (const url of uniqueUrls) {
    const result = await scanSingleArtworkUrl(url, signal);
    scannedUrls += 1;
    if (!result.safe) {
      return {
        safe: false,
        prohibited: result.prohibited,
        flags: result.flags,
        reason: result.reason,
        errored: result.errored,
        scannedUrls,
      };
    }
  }

  return {
    safe: true,
    flags: [],
    reason: null,
    scannedUrls,
  };
}
