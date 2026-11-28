import path from 'path';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';

const PRIVATE_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^0\./,
  /^0$/,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^::1$/,
  /^\[::1\]$/,
  /^\[?::ffff:/i,
  /^\[?fc[0-9a-f]{2}:/i,
  /^\[?fd[0-9a-f]{2}:/i,
  /^\[?fe80:/i,
  /^\d+$/,
  /\.local$/i,
  /\.internal$/i,
];

/**
 * Validates external URLs supplied via API query parameters to prevent SSRF
 * and block unsafe protocols (javascript:, data:, file:, loopback, RFC1918, metadata IPs).
 */
export function isSafeExternalUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 2048) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname) return false;
    for (const pattern of PRIVATE_HOST_PATTERNS) {
      if (pattern.test(hostname)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves a candidate file path strictly inside a base directory to prevent path traversal.
 */
export function resolveConfinedPath(baseDir: string, ...segments: string[]): string | null {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, ...segments);
  if (resolved === normalizedBase || resolved.startsWith(normalizedBase + path.sep)) {
    return resolved;
  }
  return null;
}

export const providerIdSchema = z
  .string()
  .trim()
  .min(1, 'Provider ID wajib diisi')
  .max(64, 'Provider ID terlalu panjang')
  .regex(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/, 'Format Provider ID tidak valid');

export const catalogQuerySchema = z.object({
  provider: providerIdSchema.default('valorafilm'),
  filter: z.string().max(256).optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  limit: z.coerce.number().int().min(1).max(60).default(24),
});

export const searchQuerySchema = z.object({
  provider: providerIdSchema.default('valorafilm'),
  q: z.string().trim().min(1, 'Kata kunci pencarian wajib diisi').max(200, 'Kata kunci terlalu panjang'),
  page: z.coerce.number().int().min(1).max(100).default(1),
  limit: z.coerce.number().int().min(1).max(60).default(24),
});

export const metaQuerySchema = z.object({
  provider: providerIdSchema.default('valorafilm'),
  link: z.string().trim().min(1, 'Parameter link wajib diisi').max(2048),
});

export const episodesQuerySchema = z.object({
  provider: providerIdSchema.default('valorafilm'),
  url: z.string().trim().min(1, 'Parameter url wajib diisi').max(2048),
  contentLink: z.string().trim().max(2048).optional(),
});

export const streamsQuerySchema = z.object({
  provider: providerIdSchema.default('valorafilm'),
  link: z.string().trim().min(1, 'Parameter link wajib diisi').max(2048),
  contentLink: z.string().trim().max(2048).optional(),
  type: z.enum(['movie', 'series', 'episode', 'tv']).optional().default('movie'),
});

export const moderationValidateBatchSchema = z.object({
  items: z
    .array(
      z.object({
        provider: providerIdSchema,
        link: z.string().trim().min(1).max(2048),
      })
    )
    .max(200),
});

export const adminModerationListQuerySchema = z.object({
  status: z
    .enum(['all', 'pending_review', 'approved', 'restricted', 'blocked', 'needs_recheck'])
    .optional()
    .default('all'),
  provider: z.string().trim().max(64).optional(),
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const adminActionBodySchema = z.object({
  reason: z.string().trim().max(300).optional(),
  note: z.string().trim().max(300).optional(),
  flags: z
    .array(
      z.enum([
        'sexual_content',
        'explicit_nudity',
        'adult_content',
        'strong_language',
        'violence',
        'graphic_violence',
        'substance_use',
        'unknown_content',
      ])
    )
    .max(8)
    .optional(),
});

export const adminEmergencyBlockSchema = z.object({
  contentId: z.string().trim().max(128).optional(),
  providerId: providerIdSchema.optional(),
  link: z.string().trim().max(2048).optional(),
  reason: z.string().trim().max(300).optional(),
  flags: z
    .array(
      z.enum([
        'sexual_content',
        'explicit_nudity',
        'adult_content',
        'strong_language',
        'violence',
        'graphic_violence',
        'substance_use',
        'unknown_content',
      ])
    )
    .max(8)
    .optional(),
});

export const adminPasswordSchema = z.object({
  password: z.string().min(1, 'Password wajib diisi').max(256),
});

/**
 * Validates that a link parameter is either a safe http(s) URL or a relative/opaque provider identifier
 * (some providers use relative slugs or IDs like "tt1234567" instead of full URLs).
 */
export function isSafeProviderLink(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed)) {
    return isSafeExternalUrl(trimmed);
  }
  // Allow relative paths or provider-specific IDs without control characters
  return !/[\r\n\0]/.test(trimmed);
}

/**
 * Simple sliding-window in-memory rate limiter for API routes.
 */
export function createRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const hits = new Map<string, number[]>();

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const windowStart = now - options.windowMs;
    const timestamps = (hits.get(ip) || []).filter((ts) => ts > windowStart);

    if (timestamps.length >= options.maxRequests) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Terlalu banyak permintaan dalam waktu singkat. Coba lagi sebentar.',
      });
      return;
    }

    timestamps.push(now);
    hits.set(ip, timestamps);

    // Opportunistic cleanup to keep memory bounded
    if (hits.size > 2000) {
      for (const [key, list] of hits.entries()) {
        const recent = list.filter((ts) => ts > windowStart);
        if (recent.length === 0) hits.delete(key);
        else hits.set(key, recent);
      }
    }

    next();
  };
}

/**
 * Lightweight bounded TTL cache for catalog and metadata responses.
 */
export class TtlCache<T> {
  private store = new Map<string, { value: T; expiresAt: number }>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;

  constructor(defaultTtlMs = 180_000, maxEntries = 300) {
    this.defaultTtlMs = defaultTtlMs;
    this.maxEntries = maxEntries;
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs = this.defaultTtlMs): void {
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  clear(): void {
    this.store.clear();
  }
}

export function sanitizeImageUrl(url?: string): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return isSafeExternalUrl(trimmed) ? trimmed : '';
  }
  return '';
}

export function sanitizeMediaUrl(url?: string): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed) && isSafeExternalUrl(trimmed)) {
    return trimmed;
  }
  return '';
}
