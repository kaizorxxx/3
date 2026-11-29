import crypto from 'crypto';
import { Readable } from 'stream';
import type { Request, Response } from 'express';
import { isSafeExternalUrl } from './security.ts';
import { moderationService } from './moderation/moderationService.ts';

interface RegisteredMediaEntry {
  url: string;
  headers: Record<string, string>;
  kind: 'media' | 'subtitle';
  streamType?: string;
  contentId?: string;
  expiresAt: number;
  signed?: boolean;
}

const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_TOKENS = 15_000;
const MAX_REDIRECTS = 5;
const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024; // 5 MB
const TOKEN_REGEX = /^[A-Za-z0-9_-]{16,64}$/;
const SIGNED_TOKEN_REGEX = /^v2\.[A-Za-z0-9_-]{32,1900}$/;

let cachedTokenKey: Buffer | null = null;
function getMediaTokenKey(): Buffer {
  if (cachedTokenKey) return cachedTokenKey;
  const seed =
    process.env.MEDIA_TOKEN_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.VERCEL_PROJECT_ID?.trim() ||
    process.env.VERCEL_GIT_REPO_ID?.trim() ||
    'valora-media-relay-serverless-key-v2';
  cachedTokenKey = crypto.createHash('sha256').update(seed).digest();
  return cachedTokenKey;
}

function encodeSignedMediaToken(entry: RegisteredMediaEntry): string | null {
  try {
    const payload = JSON.stringify({
      u: entry.url,
      h: Object.keys(entry.headers).length > 0 ? entry.headers : undefined,
      k: entry.kind === 'subtitle' ? 's' : 'm',
      t: entry.streamType,
      c: entry.contentId,
      e: entry.expiresAt,
    });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getMediaTokenKey(), iv);
    const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const token = `v2.${Buffer.concat([iv, authTag, encrypted]).toString('base64url')}`;
    return token.length <= 1850 ? token : null;
  } catch {
    return null;
  }
}

function decodeSignedMediaToken(token: string): RegisteredMediaEntry | null {
  if (!SIGNED_TOKEN_REGEX.test(token)) return null;
  try {
    const buf = Buffer.from(token.slice(3), 'base64url');
    if (buf.length < 12 + 16 + 2) return null;
    const iv = buf.subarray(0, 12);
    const authTag = buf.subarray(12, 28);
    const ciphertext = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', getMediaTokenKey(), iv);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext) as {
      u?: string;
      h?: Record<string, string>;
      k?: string;
      t?: string;
      c?: string;
      e?: number;
    };
    if (
      typeof parsed.u !== 'string' ||
      !isSafeExternalUrl(parsed.u) ||
      typeof parsed.e !== 'number' ||
      Date.now() > parsed.e
    ) {
      return null;
    }
    return {
      url: parsed.u,
      headers: sanitizeForwardHeaders(parsed.h),
      kind: parsed.k === 's' ? 'subtitle' : 'media',
      streamType: typeof parsed.t === 'string' ? parsed.t : undefined,
      contentId: typeof parsed.c === 'string' ? parsed.c : undefined,
      expiresAt: parsed.e,
      signed: true,
    };
  } catch {
    return null;
  }
}

const ALLOWED_FORWARD_HEADERS = new Set([
  'referer',
  'origin',
  'user-agent',
  'accept',
  'accept-language',
  'cookie',
  'authorization',
]);

function sanitizeForwardHeaders(raw?: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const lower = key.toLowerCase();
    if (!ALLOWED_FORWARD_HEADERS.has(lower)) continue;
    // Strip CR/LF to prevent header injection
    clean[key] = value.replace(/[\r\n]/g, '').trim();
  }
  return clean;
}

class MediaTokenRegistry {
  private readonly store = new Map<string, RegisteredMediaEntry>();
  private readonly dedupe = new Map<string, string>();
  private readonly revokedContentIds = new Set<string>();

  public register(params: {
    url: string;
    headers?: Record<string, string>;
    kind: 'media' | 'subtitle';
    streamType?: string;
    contentId?: string;
  }): string | null {
    if (!isSafeExternalUrl(params.url)) {
      return null;
    }

    const cleanHeaders = sanitizeForwardHeaders(params.headers);
    const dedupeKey = `${params.kind}|${params.streamType || ''}|${params.contentId || ''}|${params.url}|${JSON.stringify(cleanHeaders)}`;
    const existingToken = this.dedupe.get(dedupeKey);
    const now = Date.now();

    if (existingToken) {
      const entry = this.store.get(existingToken);
      if (entry && entry.expiresAt > now) {
        entry.expiresAt = now + TOKEN_TTL_MS;
        return existingToken;
      }
      this.dedupe.delete(dedupeKey);
    }

    if (this.store.size >= MAX_TOKENS) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }

    if (params.contentId) {
      this.revokedContentIds.delete(params.contentId);
    }

    const entry: RegisteredMediaEntry = {
      url: params.url,
      headers: cleanHeaders,
      kind: params.kind,
      streamType: params.streamType,
      contentId: params.contentId,
      expiresAt: now + TOKEN_TTL_MS,
      signed: false,
    };

    // Prefer stateless AES-256-GCM encrypted token so multi-instance serverless runtimes
    // (such as Vercel Functions) can resolve stream & HLS segment tokens without shared memory.
    const signedToken = encodeSignedMediaToken(entry);
    const token = signedToken || crypto.randomBytes(18).toString('base64url');
    if (signedToken) {
      entry.signed = true;
    }

    this.store.set(token, entry);
    this.dedupe.set(dedupeKey, token);

    if (this.dedupe.size > MAX_TOKENS) {
      const oldestDedupe = this.dedupe.keys().next().value;
      if (oldestDedupe !== undefined) {
        this.dedupe.delete(oldestDedupe);
      }
    }

    return token;
  }

  public revokeByContentId(contentId: string): void {
    if (!contentId) return;
    this.revokedContentIds.add(contentId);
    for (const [token, entry] of this.store.entries()) {
      if (entry.contentId === contentId) {
        this.store.delete(token);
      }
    }
    for (const [dedupeKey, token] of this.dedupe.entries()) {
      if (!this.store.has(token)) {
        this.dedupe.delete(dedupeKey);
      }
    }
  }

  public clearAll(): void {
    this.store.clear();
    this.dedupe.clear();
    this.revokedContentIds.clear();
  }

  public lookup(rawToken: string): RegisteredMediaEntry | null {
    const token = rawToken.replace(/\.(m3u8|mp4|mkv|webm|ts|m4s|vtt)$/i, '');

    if (SIGNED_TOKEN_REGEX.test(token)) {
      const cached = this.store.get(token);
      if (cached) {
        if (Date.now() > cached.expiresAt) {
          this.store.delete(token);
          return null;
        }
        if (cached.contentId && this.revokedContentIds.has(cached.contentId)) {
          this.store.delete(token);
          return null;
        }
        return cached;
      }

      const decoded = decodeSignedMediaToken(token);
      if (!decoded) return null;
      if (decoded.contentId && this.revokedContentIds.has(decoded.contentId)) {
        return null;
      }
      return decoded;
    }

    if (!TOKEN_REGEX.test(token)) return null;
    const entry = this.store.get(token);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(token);
      return null;
    }
    if (entry.contentId && this.revokedContentIds.has(entry.contentId)) {
      this.store.delete(token);
      return null;
    }
    return entry;
  }
}

export const mediaRegistry = new MediaTokenRegistry();

const MAX_RANGE_CHUNK_BYTES =
  process.env.VERCEL === '1'
    ? 2 * 1024 * 1024 // 2 MiB per Range chunk (safely under Vercel 4.5 MB serverless payload limit)
    : 4 * 1024 * 1024; // 4 MiB per Range chunk (safe under Cloud Run 32 MiB HTTP/1.1 limit)

/**
 * Clamps client Range requests to bounded chunks (max 4 MiB) so browser <video>
 * streaming works reliably behind Nginx / Cloud Run HTTP/1.1 proxies without
 * triggering 32 MiB response limits or multi-gigabyte buffering stalls.
 */
function buildClampedRangeHeader(rawRange?: string): string | undefined {
  if (!rawRange || typeof rawRange !== 'string') return undefined;
  const trimmed = rawRange.trim();
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) return undefined;

  const [, startStr, endStr] = match;

  // Suffix range: bytes=-N
  if (!startStr && endStr) {
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return undefined;
    return `bytes=-${Math.min(suffix, MAX_RANGE_CHUNK_BYTES)}`;
  }

  // Open-ended or bounded range: bytes=START- or bytes=START-END
  if (startStr) {
    const start = Number(startStr);
    if (!Number.isFinite(start) || start < 0) return undefined;

    if (!endStr) {
      return `bytes=${start}-${start + MAX_RANGE_CHUNK_BYTES - 1}`;
    }

    const requestedEnd = Number(endStr);
    if (!Number.isFinite(requestedEnd) || requestedEnd < start) return undefined;

    const clampedEnd = Math.min(requestedEnd, start + MAX_RANGE_CHUNK_BYTES - 1);
    return `bytes=${start}-${clampedEnd}`;
  }

  return undefined;
}

/**
 * Fetches an external media URL while validating every redirect hop against SSRF rules
 * and stripping sensitive auth/cookie headers on cross-origin redirects.
 */
async function fetchWithSafeRedirects(
  initialUrl: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  method: 'GET' | 'HEAD' = 'GET'
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = initialUrl;
  let activeHeaders = { ...headers };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isSafeExternalUrl(currentUrl)) {
      throw new Error('UNSAFE_REDIRECT_TARGET');
    }

    const response = await fetch(currentUrl, {
      method,
      headers: activeHeaders,
      redirect: 'manual',
      signal,
    });

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location');
      if (!location) {
        return { response, finalUrl: currentUrl };
      }
      const prevOrigin = new URL(currentUrl).origin;
      const nextUrlObj = new URL(location, currentUrl);
      // Drain redirect body if any
      try {
        await response.body?.cancel();
      } catch {
        // Ignore cancellation errors
      }
      // Strip sensitive credentials if redirected to a different origin (e.g. presigned S3/R2)
      if (nextUrlObj.origin !== prevOrigin) {
        const nextHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(activeHeaders)) {
          const lower = k.toLowerCase();
          if (lower === 'cookie' || lower === 'authorization') continue;
          nextHeaders[k] = v;
        }
        activeHeaders = nextHeaders;
      }
      currentUrl = nextUrlObj.href;
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('TOO_MANY_REDIRECTS');
}

function isHlsPlaylist(url: string, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (
    ct.includes('application/vnd.apple.mpegurl') ||
    ct.includes('application/x-mpegurl') ||
    ct.includes('audio/mpegurl')
  ) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.pathname.toLowerCase().endsWith('.m3u8');
  } catch {
    return false;
  }
}

function rewriteHlsPlaylist(
  playlistText: string,
  baseUrl: string,
  inheritedHeaders: Record<string, string>,
  contentId?: string
): string {
  const registerChild = (rawRef: string): string => {
    try {
      const absoluteUrl = new URL(rawRef, baseUrl).href;
      const isChildPlaylist = new URL(absoluteUrl).pathname.toLowerCase().endsWith('.m3u8');
      const childToken = mediaRegistry.register({
        url: absoluteUrl,
        headers: inheritedHeaders,
        kind: 'media',
        streamType: isChildPlaylist ? 'hls' : undefined,
        contentId,
      });
      if (!childToken) return rawRef;
      return isChildPlaylist
        ? `/api/proxy/stream/${childToken}.m3u8`
        : `/api/proxy/stream/${childToken}`;
    } catch {
      return rawRef;
    }
  };

  return playlistText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      // Rewrite URI="..." attributes inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, etc.
      if (trimmed.startsWith('#')) {
        if (trimmed.includes('URI="')) {
          return line.replace(/URI="([^"]+)"/g, (_match, uriValue: string) => {
            return `URI="${registerChild(uriValue)}"`;
          });
        }
        return line;
      }

      // Segment or sub-playlist URI line
      return registerChild(trimmed);
    })
    .join('\n');
}

function convertSrtToVtt(rawText: string): string {
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  if (trimmed.startsWith('WEBVTT')) {
    return trimmed;
  }
  const converted = trimmed
    .replace(/\r\n/g, '\n')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${converted}\n`;
}

function sniffMediaBytes(
  firstChunk: Uint8Array
): { kind: 'html' | 'hls' | 'mkv' | 'webm' | 'mp4' | 'ts' | 'unknown' } {
  if (!firstChunk || firstChunk.length === 0) {
    return { kind: 'unknown' };
  }

  // EBML header: 1A 45 DF A3 (Matroska / WebM)
  if (
    firstChunk.length >= 4 &&
    firstChunk[0] === 0x1a &&
    firstChunk[1] === 0x45 &&
    firstChunk[2] === 0xdf &&
    firstChunk[3] === 0xa3
  ) {
    const headerAscii = Buffer.from(firstChunk.subarray(0, Math.min(64, firstChunk.length)))
      .toString('latin1')
      .toLowerCase();
    if (headerAscii.includes('webm')) {
      return { kind: 'webm' };
    }
    return { kind: 'mkv' };
  }

  // ISO BMFF / MP4: bytes 4..7 === "ftyp"
  if (
    firstChunk.length >= 8 &&
    firstChunk[4] === 0x66 &&
    firstChunk[5] === 0x74 &&
    firstChunk[6] === 0x79 &&
    firstChunk[7] === 0x70
  ) {
    return { kind: 'mp4' };
  }

  // Text-based inspection (HLS playlist or HTML error page)
  const headText = Buffer.from(firstChunk.subarray(0, Math.min(256, firstChunk.length)))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  const lowerHead = headText.toLowerCase();

  if (headText.startsWith('#EXTM3U')) {
    return { kind: 'hls' };
  }

  if (
    lowerHead.startsWith('<!doctype html') ||
    lowerHead.startsWith('<html') ||
    lowerHead.startsWith('<head') ||
    lowerHead.startsWith('<body') ||
    lowerHead.startsWith('<script') ||
    lowerHead.startsWith('<?xml')
  ) {
    return { kind: 'html' };
  }

  // MPEG-TS sync byte 0x47 at offsets 0 and 188
  if (firstChunk.length >= 189 && firstChunk[0] === 0x47 && firstChunk[188] === 0x47) {
    return { kind: 'ts' };
  }

  return { kind: 'unknown' };
}

function resolveMediaContentType(
  upstreamType: string | null,
  finalUrl: string,
  streamType?: string,
  sniffed?: ReturnType<typeof sniffMediaBytes>
): string {
  // Trust actual container magic bytes over mislabeled upstream Content-Type
  // (critical because server.ts sets X-Content-Type-Options: nosniff)
  if (sniffed) {
    if (sniffed.kind === 'mkv') return 'video/x-matroska';
    if (sniffed.kind === 'webm') return 'video/webm';
    if (sniffed.kind === 'mp4') return 'video/mp4';
    if (sniffed.kind === 'ts') return 'video/mp2t';
    if (sniffed.kind === 'hls') return 'application/vnd.apple.mpegurl';
  }

  const ct = (upstreamType || '').toLowerCase();
  if (ct && !ct.includes('octet-stream') && !ct.includes('binary')) {
    return upstreamType!;
  }
  const combined = `${finalUrl} ${streamType || ''}`.toLowerCase();
  if (combined.includes('.m3u8') || combined.includes('m3u8') || combined.includes('hls')) {
    return 'application/vnd.apple.mpegurl';
  }
  if (combined.includes('.mp4') || combined.includes('mp4')) {
    return 'video/mp4';
  }
  if (combined.includes('.webm') || combined.includes('webm')) {
    return 'video/webm';
  }
  if (combined.includes('.mkv') || combined.includes('mkv')) {
    return 'video/x-matroska';
  }
  if (combined.includes('.ts')) {
    return 'video/mp2t';
  }
  if (combined.includes('.m4s')) {
    return 'video/iso.segment';
  }
  return 'video/mp4';
}

export async function handleMediaRelay(
  req: Request,
  res: Response,
  moderationCheck: (contentId: string) => boolean = (cid) =>
    moderationService.isContentApprovedById(cid)
): Promise<void> {
  const rawToken = req.params.token;
  const token = typeof rawToken === 'string' ? rawToken : '';
  const entry = mediaRegistry.lookup(token);

  if (!entry) {
    res.status(404).json({
      ok: false,
      code: 'MEDIA_TOKEN_INVALID',
      message: 'Token media tidak ditemukan atau sudah kedaluwarsa. Muat ulang halaman player.',
    });
    return;
  }

  // Live moderation re-verification before relaying any stream or subtitle segment.
  // On stateless serverless runtimes (Vercel), a valid AES-GCM signed v2 token was only
  // minted after moderation approval on another instance; verify it is not explicitly blocked.
  if (entry.contentId) {
    const isBlocked =
      process.env.VERCEL === '1' && entry.signed
        ? moderationService.isContentExplicitlyBlockedById(entry.contentId)
        : !moderationCheck(entry.contentId);
    if (isBlocked) {
      mediaRegistry.revokeByContentId(entry.contentId);
      res.status(403).json({
        ok: false,
        code: 'CONTENT_BLOCKED',
        message: 'Akses stream ditolak karena konten tidak lagi memenuhi kebijakan moderasi.',
      });
      return;
    }
  }

  const controller = new AbortController();
  const connectTimer = setTimeout(() => controller.abort(), 20_000);

  // Abort upstream fetch only if client disconnects before response finishes
  const onResponseClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onResponseClose);

  try {
    const outboundHeaders: Record<string, string> = {
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      ...entry.headers,
    };

    const isHeadRequest = req.method === 'HEAD';
    const likelyHls =
      entry.kind === 'media' &&
      (entry.streamType === 'hls' || entry.url.toLowerCase().includes('.m3u8'));

    // Forward clamped Range header for direct media so <video> seeking works and
    // responses stay well under serverless/Cloud Run payload limits.
    if (isHeadRequest && entry.kind === 'media' && !likelyHls) {
      outboundHeaders.Range = 'bytes=0-63';
    } else if (!isHeadRequest && entry.kind === 'media' && !likelyHls) {
      const clampedRange = buildClampedRangeHeader(req.headers.range);
      if (clampedRange) {
        outboundHeaders.Range = clampedRange;
      }
    }

    let { response: upstream, finalUrl } = await fetchWithSafeRedirects(
      entry.url,
      outboundHeaders,
      controller.signal,
      'GET'
    );

    // Retry cleanly if upstream rejects Range probe or Referer/Origin policy (e.g. 400/403/416)
    if (!upstream.ok && upstream.status !== 206) {
      const retryHeaders: Record<string, string> = { ...outboundHeaders };
      let shouldRetry = false;

      if (
        isHeadRequest &&
        outboundHeaders.Range &&
        (upstream.status === 400 || upstream.status === 403 || upstream.status === 416)
      ) {
        delete retryHeaders.Range;
        shouldRetry = true;
      } else if (upstream.status === 403) {
        const hasReferer = Object.keys(retryHeaders).some((k) => k.toLowerCase() === 'referer');
        if (hasReferer) {
          for (const k of Object.keys(retryHeaders)) {
            const lower = k.toLowerCase();
            if (lower === 'referer' || lower === 'origin') {
              delete retryHeaders[k];
            }
          }
          shouldRetry = true;
        } else {
          try {
            const targetOrigin = new URL(entry.url).origin;
            retryHeaders.Referer = `${targetOrigin}/`;
            retryHeaders.Origin = targetOrigin;
            shouldRetry = true;
          } catch {
            // Ignore malformed URL
          }
        }
      }

      if (shouldRetry) {
        try {
          await upstream.body?.cancel();
        } catch {
          // Ignore
        }
        const retried = await fetchWithSafeRedirects(
          entry.url,
          retryHeaders,
          controller.signal,
          'GET'
        );
        upstream = retried.response;
        finalUrl = retried.finalUrl;
      }
    }

    clearTimeout(connectTimer);

    if (!upstream.ok && upstream.status !== 206) {
      try {
        await upstream.body?.cancel();
      } catch {
        // Ignore
      }
      const status =
        upstream.status === 404 || upstream.status === 410 || upstream.status === 416
          ? upstream.status
          : 422;
      res.setHeader('X-Valora-Relay-Reason', `upstream_http_${upstream.status}`);
      res.status(status).json({
        ok: false,
        code: 'UPSTREAM_MEDIA_ERROR',
        upstreamStatus: upstream.status,
        message: `Server media mengembalikan status HTTP ${upstream.status}.`,
      });
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';

    // Subtitle relay (converts .srt to WebVTT automatically for browser <track>)
    if (entry.kind === 'subtitle') {
      const contentLen = Number(upstream.headers.get('content-length') || 0);
      if (contentLen > MAX_SUBTITLE_BYTES) {
        await upstream.body?.cancel();
        res.status(413).end();
        return;
      }
      if (isHeadRequest) {
        try {
          await upstream.body?.cancel();
        } catch {
          // Ignore
        }
        res.status(200);
        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.end();
        return;
      }
      const text = await upstream.text();
      const vtt = convertSrtToVtt(text);
      res.status(200);
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.send(vtt);
      return;
    }

    // Immediate rejection if upstream explicitly returned an HTML page instead of media
    if (contentType.toLowerCase().includes('text/html')) {
      try {
        await upstream.body?.cancel();
      } catch {
        // Ignore
      }
      res.status(422).json({
        ok: false,
        code: 'UPSTREAM_NOT_MEDIA',
        message: 'Server sumber mengembalikan halaman HTML, bukan stream video.',
      });
      return;
    }

    // HLS playlist rewriting (keeps every sub-playlist & segment same-origin, zero CORS errors)
    if (isHlsPlaylist(finalUrl, contentType)) {
      const contentLen = Number(upstream.headers.get('content-length') || 0);
      if (contentLen > MAX_PLAYLIST_BYTES) {
        await upstream.body?.cancel();
        res.status(413).end();
        return;
      }
      if (isHeadRequest) {
        try {
          await upstream.body?.cancel();
        } catch {
          // Ignore
        }
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('X-Valora-Stream-Format', 'hls');
        res.end();
        return;
      }
      const playlistText = await upstream.text();
      if (playlistText.includes('#EXTM3U')) {
        const rewritten = rewriteHlsPlaylist(
          playlistText,
          finalUrl,
          entry.headers,
          entry.contentId
        );
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('X-Valora-Stream-Format', 'hls');
        res.setHeader('Cache-Control', 'no-store');
        res.send(rewritten);
        return;
      }
      res.status(200);
      res.setHeader('Content-Type', contentType);
      res.send(playlistText);
      return;
    }

    // Peek at the first chunk for accurate MIME sniffing (MKV vs MP4 vs hidden HLS vs HTML)
    let firstChunk: Uint8Array | null = null;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

    if (upstream.body) {
      reader = upstream.body.getReader();
      const firstRead = await reader.read();
      if (!firstRead.done && firstRead.value) {
        firstChunk = firstRead.value;
      }
    }

    const sniffed = firstChunk ? sniffMediaBytes(firstChunk) : { kind: 'unknown' as const };

    // Reject disguised HTML error/interstitial pages cleanly (422 avoids Nginx 502 hijack)
    if (sniffed.kind === 'html') {
      try {
        await reader?.cancel();
      } catch {
        // Ignore
      }
      res.status(422).json({
        ok: false,
        code: 'UPSTREAM_NOT_MEDIA',
        message: 'Server sumber mengembalikan halaman HTML, bukan file video.',
      });
      return;
    }

    // Hidden HLS playlist (URL did not end in .m3u8 and upstream sent text/plain or octet-stream)
    if (sniffed.kind === 'hls') {
      if (isHeadRequest) {
        try {
          await reader?.cancel();
        } catch {
          // Ignore
        }
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('X-Valora-Stream-Format', 'hls');
        res.end();
        return;
      }

      const chunks: Uint8Array[] = firstChunk ? [firstChunk] : [];
      let totalBytes = firstChunk?.length || 0;
      if (reader) {
        while (totalBytes < MAX_PLAYLIST_BYTES) {
          const next = await reader.read();
          if (next.done) break;
          if (next.value) {
            chunks.push(next.value);
            totalBytes += next.value.length;
          }
        }
      }
      const playlistText = Buffer.concat(chunks).toString('utf8');
      const rewritten = rewriteHlsPlaylist(
        playlistText,
        finalUrl,
        entry.headers,
        entry.contentId
      );
      res.status(200);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('X-Valora-Stream-Format', 'hls');
      res.setHeader('Cache-Control', 'no-store');
      res.send(rewritten);
      return;
    }

    const resolvedContentType = resolveMediaContentType(
      upstream.headers.get('content-type'),
      finalUrl,
      entry.streamType,
      sniffed
    );

    if (isHeadRequest) {
      try {
        await reader?.cancel();
      } catch {
        // Ignore
      }
      res.status(200);
      res.setHeader('Content-Type', resolvedContentType);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Accept-Ranges', 'bytes');
      if (sniffed.kind !== 'unknown') {
        res.setHeader('X-Valora-Stream-Format', sniffed.kind);
      }
      const contentRange = upstream.headers.get('content-range');
      const totalMatch = contentRange?.match(/\/(\d+)$/);
      if (totalMatch?.[1]) {
        res.setHeader('Content-Length', totalMatch[1]);
      } else {
        const cl = upstream.headers.get('content-length');
        if (cl) res.setHeader('Content-Length', cl);
      }
      res.end();
      return;
    }

    const isDownloadRequest = req.query.download === '1' || req.query.download === 'true';
    let contentDisposition = 'inline';
    if (isDownloadRequest) {
      const rawFilename =
        typeof req.query.filename === 'string' ? req.query.filename : 'video.mp4';
      const safeFilename =
        rawFilename
          .replace(/[^a-zA-Z0-9._ -]/g, '')
          .replace(/\.{2,}/g, '.')
          .trim()
          .slice(0, 100) || 'video.mp4';
      contentDisposition = `attachment; filename="${safeFilename}"`;
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', resolvedContentType);
    res.setHeader('Content-Disposition', contentDisposition);
    res.setHeader('X-Accel-Buffering', 'no');
    if (sniffed.kind !== 'unknown') {
      res.setHeader('X-Valora-Stream-Format', sniffed.kind);
    }

    const passthroughHeaders = [
      'content-length',
      'content-range',
      'accept-ranges',
      'etag',
      'last-modified',
    ];
    for (const h of passthroughHeaders) {
      const val = upstream.headers.get(h);
      if (val) {
        res.setHeader(h, val);
      }
    }
    if (!upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    res.setHeader('Cache-Control', 'private, max-age=300');

    if (!firstChunk && !reader) {
      res.end();
      return;
    }

    // Stream first chunk + remaining upstream chunks through Node Readable so
    // backpressure and client disconnects are handled cleanly.
    const nodeStream = new Readable({
      async read() {
        try {
          if (firstChunk) {
            const chunk = firstChunk;
            firstChunk = null;
            this.push(Buffer.from(chunk));
            return;
          }
          if (!reader) {
            this.push(null);
            return;
          }
          const { done, value } = await reader.read();
          if (done) {
            this.push(null);
          } else if (value) {
            this.push(Buffer.from(value));
          }
        } catch (streamErr) {
          this.destroy(streamErr instanceof Error ? streamErr : new Error('STREAM_READ_ERROR'));
        }
      },
      destroy(err, cb) {
        reader?.cancel().catch(() => {});
        cb(err);
      },
    });

    const cleanupStream = () => {
      res.off('close', onResponseClose);
      if (!nodeStream.destroyed) {
        nodeStream.destroy();
      }
    };

    res.once('close', cleanupStream);
    res.once('finish', () => {
      res.off('close', onResponseClose);
    });

    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    nodeStream.pipe(res);
  } catch (error) {
    clearTimeout(connectTimer);
    res.off('close', onResponseClose);
    if (controller.signal.aborted && (res.destroyed || !res.writable)) {
      return;
    }
    const errMsg = error instanceof Error ? error.message : 'MEDIA_RELAY_ERROR';
    if (!res.headersSent) {
      if (errMsg === 'UNSAFE_REDIRECT_TARGET') {
        res.status(403).json({
          ok: false,
          code: 'UNSAFE_MEDIA_REDIRECT',
          message: 'Pengalihan server media ditolak demi keamanan jaringan.',
        });
        return;
      }
      res.status(422).json({
        ok: false,
        code: 'MEDIA_RELAY_FAILED',
        message: 'Gagal meneruskan stream dari server sumber atau koneksi timeout.',
      });
    }
  }
}
