import 'dotenv/config';
import axios from 'axios';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  assertPublicHttpUrl,
  lookupAllowedStream,
  registerAllowedStreamUrl,
} from './server/streamAllowlist.js';

export { registerAllowedStreamUrl };

const MAX_REDIRECTS = 5;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 600;
const MAX_RANGE_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB per Range chunk

const rateHits = new Map();

function buildAllowedCorsOrigins(req) {
  const allowed = new Set([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);

  const rawAppUrl = process.env.APP_URL?.trim();
  if (rawAppUrl) {
    try {
      allowed.add(new URL(rawAppUrl).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }

  const extra = (process.env.CORS_ALLOWED_ORIGINS || '').split(',');
  for (const item of extra) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    try {
      allowed.add(new URL(trimmed).origin);
    } catch {
      // Ignore malformed entry
    }
  }

  const forwardedHost =
    (typeof req.headers['x-forwarded-host'] === 'string' &&
      req.headers['x-forwarded-host'].split(',')[0].trim()) ||
    req.headers.host;
  if (forwardedHost) {
    allowed.add(`https://${forwardedHost}`);
    allowed.add(`http://${forwardedHost}`);
  }

  return allowed;
}

/**
 * Explicit allowlist CORS middleware allowing the frontend origin for API and media streaming.
 */
export function corsMiddleware(req, res, next) {
  const origin = req.headers.origin;
  const allowedOrigins = buildAllowedCorsOrigins(req);

  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Range, Content-Type, Accept, Origin, X-Requested-With'
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Valora-Stream-Format'
  );
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}

function proxyRateLimiter(req, res, next) {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;
  const timestamps = (rateHits.get(ip) || []).filter((ts) => ts > windowStart);

  if (timestamps.length >= RATE_MAX_REQUESTS) {
    res.status(429).json({
      ok: false,
      code: 'RATE_LIMITED',
      message: 'Terlalu banyak permintaan stream. Coba lagi sebentar.',
    });
    return;
  }

  timestamps.push(now);
  rateHits.set(ip, timestamps);
  next();
}

function buildClampedRangeHeader(rawRange) {
  if (!rawRange || typeof rawRange !== 'string') return undefined;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rawRange.trim());
  if (!match) return undefined;
  const [, startStr, endStr] = match;

  if (!startStr && endStr) {
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return undefined;
    return `bytes=-${Math.min(suffix, MAX_RANGE_CHUNK_BYTES)}`;
  }

  if (startStr) {
    const start = Number(startStr);
    if (!Number.isFinite(start) || start < 0) return undefined;
    if (!endStr) {
      return `bytes=${start}-${start + MAX_RANGE_CHUNK_BYTES - 1}`;
    }
    const requestedEnd = Number(endStr);
    if (!Number.isFinite(requestedEnd) || requestedEnd < start) return undefined;
    return `bytes=${start}-${Math.min(requestedEnd, start + MAX_RANGE_CHUNK_BYTES - 1)}`;
  }

  return undefined;
}

async function fetchStreamWithAxios(initialUrl, headers, signal) {
  let currentUrl = initialUrl;
  let activeHeaders = { ...headers };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertPublicHttpUrl(currentUrl);

    const response = await axios.get(currentUrl, {
      headers: activeHeaders,
      responseType: 'stream',
      maxRedirects: 0,
      timeout: 20_000,
      signal,
      validateStatus: () => true,
    });

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers?.location;
      if (response.data && typeof response.data.destroy === 'function') {
        response.data.destroy();
      }
      if (!location) {
        return { response, finalUrl: currentUrl };
      }

      const prevOrigin = new URL(currentUrl).origin;
      const nextUrlObj = new URL(location, currentUrl);
      if (nextUrlObj.origin !== prevOrigin) {
        const stripped = {};
        for (const [k, v] of Object.entries(activeHeaders)) {
          const lower = k.toLowerCase();
          if (lower === 'cookie' || lower === 'authorization') continue;
          stripped[k] = v;
        }
        activeHeaders = stripped;
      }

      currentUrl = nextUrlObj.href;
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('TOO_MANY_REDIRECTS');
}

function inferContentType(upstreamType, finalUrl) {
  const ct = String(upstreamType || '').toLowerCase();
  if (ct && !ct.includes('octet-stream') && !ct.includes('binary')) {
    return upstreamType;
  }
  const lower = finalUrl.toLowerCase();
  if (lower.includes('.m3u8')) return 'application/vnd.apple.mpegurl';
  if (lower.includes('.mp4')) return 'video/mp4';
  if (lower.includes('.webm')) return 'video/webm';
  if (lower.includes('.mkv')) return 'video/x-matroska';
  if (lower.includes('.ts')) return 'video/mp2t';
  if (lower.includes('.vtt')) return 'text/vtt; charset=utf-8';
  return 'video/mp4';
}

/**
 * Express handler for `GET/HEAD /api/proxy-stream?url=<encoded_stream_url>`.
 * Uses axios (`responseType: 'stream'`) with server-managed Referer/Origin headers
 * and pipes binary media chunks back to the client with Range & CORS support.
 */
export async function proxyStreamHandler(req, res) {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({
      ok: false,
      code: 'MISSING_STREAM_URL',
      message: 'Parameter query "url" wajib diisi.',
    });
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = await assertPublicHttpUrl(rawUrl);
  } catch (err) {
    const code = err instanceof Error ? err.message : 'INVALID_URL';
    res.status(400).json({
      ok: false,
      code,
      message: 'URL stream tidak valid atau mengarah ke alamat jaringan yang diblokir.',
    });
    return;
  }

  const allowCheck = lookupAllowedStream(parsedUrl);
  if (!allowCheck.allowed) {
    res.status(403).json({
      ok: false,
      code: 'STREAM_HOST_NOT_ALLOWED',
      message:
        'Host stream tidak terdaftar dari provider aktif atau PROXY_ALLOWED_HOSTS.',
    });
    return;
  }

  const controller = new AbortController();
  const isHeadRequest = req.method === 'HEAD';
  const onResponseClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onResponseClose);

  try {
    const outboundHeaders = {
      Accept: '*/*',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      ...allowCheck.headers,
    };

    const likelyHls = parsedUrl.pathname.toLowerCase().endsWith('.m3u8');
    if (isHeadRequest && !likelyHls) {
      outboundHeaders.Range = 'bytes=0-63';
    } else if (!isHeadRequest && !likelyHls) {
      const clampedRange = buildClampedRangeHeader(req.headers.range);
      if (clampedRange) {
        outboundHeaders.Range = clampedRange;
      }
    }

    const { response: upstream, finalUrl } = await fetchStreamWithAxios(
      parsedUrl.href,
      outboundHeaders,
      controller.signal
    );

    if (upstream.status < 200 || (upstream.status >= 300 && upstream.status !== 206)) {
      if (upstream.data && typeof upstream.data.destroy === 'function') {
        upstream.data.destroy();
      }
      res.status(upstream.status === 404 || upstream.status === 410 ? upstream.status : 422).json({
        ok: false,
        code: 'UPSTREAM_STREAM_ERROR',
        upstreamStatus: upstream.status,
        message: `Server media mengembalikan status HTTP ${upstream.status}.`,
      });
      return;
    }

    const upstreamContentType = String(upstream.headers['content-type'] || '');
    if (upstreamContentType.toLowerCase().includes('text/html')) {
      if (upstream.data && typeof upstream.data.destroy === 'function') {
        upstream.data.destroy();
      }
      res.status(422).json({
        ok: false,
        code: 'UPSTREAM_NOT_MEDIA',
        message: 'Server sumber mengembalikan halaman HTML, bukan stream video.',
      });
      return;
    }

    const contentType = inferContentType(upstreamContentType, finalUrl);

    if (isHeadRequest) {
      if (upstream.data && typeof upstream.data.destroy === 'function') {
        upstream.data.destroy();
      }
      res.status(200);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Accept-Ranges', 'bytes');
      const contentRange = upstream.headers['content-range'];
      const totalMatch = typeof contentRange === 'string' ? contentRange.match(/\/(\d+)$/) : null;
      if (totalMatch?.[1]) {
        res.setHeader('Content-Length', totalMatch[1]);
      } else if (upstream.headers['content-length']) {
        res.setHeader('Content-Length', upstream.headers['content-length']);
      }
      res.end();
      return;
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Accel-Buffering', 'no');

    const safePassthrough = [
      'content-length',
      'content-range',
      'accept-ranges',
      'etag',
      'last-modified',
    ];
    for (const headerName of safePassthrough) {
      const value = upstream.headers[headerName];
      if (value !== undefined) {
        res.setHeader(headerName, value);
      }
    }
    if (!upstream.headers['accept-ranges']) {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    res.setHeader('Cache-Control', 'private, max-age=300');

    res.once('close', () => {
      res.off('close', onResponseClose);
      if (upstream.data && typeof upstream.data.destroy === 'function') {
        upstream.data.destroy();
      }
    });
    res.once('finish', () => {
      res.off('close', onResponseClose);
    });

    upstream.data.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    upstream.data.pipe(res);
  } catch (err) {
    res.off('close', onResponseClose);
    if (controller.signal.aborted && (res.destroyed || !res.writable)) {
      return;
    }
    const errCode = err instanceof Error ? err.message : 'PROXY_STREAM_FAILED';
    if (!res.headersSent) {
      if (errCode === 'BLOCKED_HOST') {
        res.status(403).json({
          ok: false,
          code: 'UNSAFE_REDIRECT_TARGET',
          message: 'Pengalihan server media ditolak demi keamanan jaringan.',
        });
        return;
      }
      res.status(422).json({
        ok: false,
        code: 'PROXY_STREAM_FAILED',
        message: 'Gagal mengambil stream media dari server sumber.',
      });
    }
  }
}

export function createApiAdapterRouter() {
  const router = express.Router();
  router.use(corsMiddleware);
  router.get('/proxy-stream', proxyRateLimiter, (req, res) => {
    void proxyStreamHandler(req, res);
  });
  router.head('/proxy-stream', proxyRateLimiter, (req, res) => {
    void proxyStreamHandler(req, res);
  });
  return router;
}

export function createExpressAdapterApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', createApiAdapterRouter());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'valora-film-express-adapter',
      timestamp: new Date().toISOString(),
    });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const port = Number(process.env.PORT) || 3000;
  const app = createExpressAdapterApp();
  app.listen(port, '0.0.0.0', () => {
    console.log(`Valora Film Express backend adapter listening on http://0.0.0.0:${port}`);
  });
}

export default createApiAdapterRouter;
