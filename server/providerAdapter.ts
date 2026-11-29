import express, { Router, type Request, type Response } from 'express';
import {
  clearAllowedStreams,
  registerAllowedStreamUrl,
  revokeAllowedStreamsByContentId,
  setStreamModerationChecker,
} from './streamAllowlist.js';
import { handleMediaRelay, mediaRegistry } from './mediaRelay.ts';
import {
  parseDohConfigFromHeaders,
  runWithDohConfig,
  testDohResolution,
} from './dnsResolver.ts';
import {
  adminActionBodySchema,
  adminEmergencyBlockSchema,
  adminModerationListQuerySchema,
  adminPasswordSchema,
  catalogQuerySchema,
  createRateLimiter,
  episodesQuerySchema,
  isSafeProviderLink,
  metaQuerySchema,
  moderationValidateBatchSchema,
  sanitizeImageUrl,
  sanitizeMediaUrl,
  searchQuerySchema,
  streamsQuerySchema,
  TtlCache,
} from './security.ts';
import { providerRuntime, ProviderRuntimeError } from './providerRuntime.ts';
import {
  moderationService as defaultModerationService,
  type ModerationService,
} from './moderation/moderationService.ts';
import type { AuthenticatedAdminRequest } from './moderation/adminAuth.ts';
import type { CatalogItem, EpisodeLink, Info, Post, SafeStream, Stream } from './types.ts';

interface CachedRawCatalog {
  catalog: CatalogItem[];
  genres: CatalogItem[];
  posts: Post[];
}

export interface ProviderRuntimeLike {
  getStatus: typeof providerRuntime.getStatus;
  refresh: typeof providerRuntime.refresh;
  getEnabledProviders: typeof providerRuntime.getEnabledProviders;
  getCatalogDefinitions: typeof providerRuntime.getCatalogDefinitions;
  getPosts: typeof providerRuntime.getPosts;
  getSearchPosts: typeof providerRuntime.getSearchPosts;
  getMeta: typeof providerRuntime.getMeta;
  getEpisodes: typeof providerRuntime.getEpisodes;
  getStream: typeof providerRuntime.getStream;
}

export interface ProviderAdapterRouterDeps {
  moderation?: ModerationService;
  runtime?: ProviderRuntimeLike;
}

const cacheTtlMs = Number(process.env.CACHE_TTL_MS) > 0 ? Number(process.env.CACHE_TTL_MS) : 180_000;

function sanitizePost(post: Post, providerId: string): Post | null {
  if (!post || typeof post.title !== 'string' || typeof post.link !== 'string') {
    return null;
  }
  const title = post.title.trim();
  const link = post.link.trim();
  if (!link || !isSafeProviderLink(link)) {
    return null;
  }
  return {
    title,
    link,
    image: sanitizeImageUrl(post.image),
    provider: post.provider || providerId,
  };
}

function sanitizeInfo(info: Info): Info {
  return {
    title: typeof info.title === 'string' ? info.title.trim() : '',
    image: sanitizeImageUrl(info.image),
    poster: sanitizeImageUrl(info.poster),
    logo: sanitizeImageUrl(info.logo),
    synopsis: typeof info.synopsis === 'string' ? info.synopsis.trim() : undefined,
    imdbId: typeof info.imdbId === 'string' && info.imdbId.trim() ? info.imdbId.trim() : undefined,
    tmdbId: typeof info.tmdbId === 'string' && info.tmdbId.trim() ? info.tmdbId.trim() : undefined,
    type: typeof info.type === 'string' && info.type.trim() ? info.type.trim() : undefined,
    tags: Array.isArray(info.tags)
      ? info.tags.filter((t): t is string => typeof t === 'string' && Boolean(t.trim()))
      : undefined,
    cast: Array.isArray(info.cast)
      ? info.cast.filter((c): c is string => typeof c === 'string' && Boolean(c.trim()))
      : undefined,
    rating: typeof info.rating === 'string' && info.rating.trim() ? info.rating.trim() : undefined,
    webUrl: info.webUrl && isSafeProviderLink(info.webUrl) ? info.webUrl : undefined,
    linkList: Array.isArray(info.linkList)
      ? info.linkList
          .filter((item) => item && typeof item === 'object' && typeof item.title === 'string')
          .map((item) => ({
            title: item.title.trim(),
            quality:
              typeof item.quality === 'string' && item.quality.trim()
                ? item.quality.trim()
                : undefined,
            episodesLink:
              typeof item.episodesLink === 'string' && isSafeProviderLink(item.episodesLink)
                ? item.episodesLink.trim()
                : undefined,
            directLinks: Array.isArray(item.directLinks)
              ? item.directLinks
                  .filter(
                    (dl) =>
                      dl &&
                      typeof dl === 'object' &&
                      typeof dl.title === 'string' &&
                      typeof dl.link === 'string' &&
                      isSafeProviderLink(dl.link)
                  )
                  .map((dl) => ({
                    title: dl.title.trim(),
                    link: dl.link.trim(),
                    type: typeof dl.type === 'string' ? dl.type : undefined,
                    description:
                      typeof dl.description === 'string' ? dl.description.trim() : undefined,
                    image: sanitizeImageUrl(dl.image),
                  }))
              : undefined,
          }))
      : [],
  };
}

function sanitizeEpisode(ep: EpisodeLink): EpisodeLink | null {
  if (!ep || typeof ep.title !== 'string' || typeof ep.link !== 'string') return null;
  if (!isSafeProviderLink(ep.link)) return null;
  return {
    title: ep.title.trim(),
    link: ep.link.trim(),
    description: typeof ep.description === 'string' ? ep.description.trim() : undefined,
    image: sanitizeImageUrl(ep.image),
  };
}

/**
 * Registers valid stream & subtitle URLs inside the server-side media relay bound to
 * the moderated parent `contentId` so blocking content immediately revokes live playback.
 */
function sanitizeStream(stream: Stream, contentId: string): SafeStream | null {
  if (!stream || typeof stream.link !== 'string') return null;
  const safeUrl = sanitizeMediaUrl(stream.link);
  if (!safeUrl) return null;

  const streamHeaders =
    stream.headers && typeof stream.headers === 'object'
      ? (stream.headers as Record<string, string>)
      : undefined;
  const hasCustomHeaders = Boolean(streamHeaders && Object.keys(streamHeaders).length > 0);
  const rawType =
    typeof stream.type === 'string' && stream.type.trim() ? stream.type.trim() : 'unknown';
  const isHlsUrl =
    rawType.toLowerCase().includes('m3u8') ||
    rawType.toLowerCase().includes('hls') ||
    safeUrl.toLowerCase().includes('.m3u8');
  const resolvedType = isHlsUrl ? 'hls' : rawType;

  const mediaToken = mediaRegistry.register({
    url: safeUrl,
    headers: streamHeaders,
    kind: 'media',
    streamType: resolvedType,
    contentId,
  });
  if (!mediaToken) return null;
  registerAllowedStreamUrl(safeUrl, streamHeaders, contentId);

  const subtitles = Array.isArray(stream.subtitles)
    ? stream.subtitles
        .map((sub) => {
          const uri = sanitizeMediaUrl(sub.uri || sub.url);
          if (!uri) return null;
          const subToken = mediaRegistry.register({
            url: uri,
            headers: streamHeaders,
            kind: 'subtitle',
            contentId,
          });
          if (!subToken) return null;
          registerAllowedStreamUrl(uri, streamHeaders, contentId);
          return {
            title: (sub.title || sub.language || 'Subtitle').trim(),
            language: typeof sub.language === 'string' ? sub.language.trim() : undefined,
            uri: `/api/proxy/stream/${subToken}.vtt`,
            type: 'text/vtt',
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
    : undefined;

  return {
    server:
      typeof stream.server === 'string' && stream.server.trim() ? stream.server.trim() : 'Server',
    link: isHlsUrl ? `/api/proxy/stream/${mediaToken}.m3u8` : `/api/proxy/stream/${mediaToken}`,
    directLink: !hasCustomHeaders ? safeUrl : undefined,
    type: resolvedType,
    quality:
      typeof stream.quality === 'string' && stream.quality.trim()
        ? stream.quality.trim()
        : undefined,
    subtitles: subtitles && subtitles.length > 0 ? subtitles : undefined,
    requiresCustomHeaders: hasCustomHeaders,
  };
}

function handleApiError(res: Response, error: unknown, contextLabel: string) {
  if (error instanceof ProviderRuntimeError) {
    res.status(error.statusCode).json({
      ok: false,
      code: error.code,
      message: error.message,
    });
    return;
  }

  // Log server-side concisely without leaking stack traces to browser
  const errName = error instanceof Error ? error.name : 'UnknownError';
  console.error(`[ValoraAPI] ${contextLabel} failed: ${errName}`);

  res.status(502).json({
    ok: false,
    code: 'PROVIDER_REQUEST_FAILED',
    message: 'Provider sedang tidak dapat diakses atau mengembalikan respons yang tidak valid.',
  });
}

function buildAllowedOrigins(req: Request): Set<string> {
  const allowed = new Set<string>(['http://localhost:3000', 'http://127.0.0.1:3000']);

  const rawAppUrl = process.env.APP_URL?.trim();
  if (rawAppUrl) {
    try {
      allowed.add(new URL(rawAppUrl).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }

  const extraOrigins = process.env.CORS_ALLOWED_ORIGINS?.split(',') || [];
  for (const item of extraOrigins) {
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

export function createProviderAdapterRouter(deps: ProviderAdapterRouterDeps = {}): Router {
  const router = Router();
  const moderation = deps.moderation ?? defaultModerationService;
  const runtime = deps.runtime ?? providerRuntime;

  const rawCatalogCache = new TtlCache<CachedRawCatalog>(cacheTtlMs, 200);
  const rawSearchCache = new TtlCache<Post[]>(cacheTtlMs, 200);
  const rawMetaCache = new TtlCache<Info>(cacheTtlMs * 2, 200);

  // Immediately invalidate public caches and revoke live stream tokens whenever moderation changes
  moderation.onCacheInvalidate((contentId) => {
    rawCatalogCache.clear();
    rawSearchCache.clear();
    rawMetaCache.clear();
    if (contentId === '*') {
      mediaRegistry.clearAll();
      clearAllowedStreams();
    } else {
      mediaRegistry.revokeByContentId(contentId);
      revokeAllowedStreamsByContentId(contentId);
    }
  });

  // Bind external /api/proxy-stream allowlist live moderation verification
  setStreamModerationChecker((contentId: string) => moderation.isContentApprovedById(contentId));

  // Explicit CORS middleware (strict origin allowlist — never wildcard for authenticated routes)
  router.use((req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    const isMediaRoute = req.path.startsWith('/proxy/stream/') || req.path.startsWith('/media/');
    const allowedOrigins = buildAllowedOrigins(req);

    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Range, Content-Type, Accept, Origin, X-Requested-With, Authorization, X-Valora-DoH-Provider, X-Valora-DoH-Url'
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Valora-Stream-Format, X-Moderation-Filter-Ms'
    );
    res.setHeader('Access-Control-Max-Age', '86400');

    if (isMediaRoute) {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    const dohConfig = parseDohConfigFromHeaders(req.headers);
    runWithDohConfig(dohConfig, () => next());
  });

  // JSON body parser for POST endpoints (bounded to 64 KiB)
  router.use(express.json({ limit: '64kb' }));

  // Dedicated generous rate limit for HLS/Range media segments so playback never stalls
  const mediaLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 600,
  });

  const liveModerationCheck = (cid: string) => moderation.isContentApprovedById(cid);

  // Token-scoped server-side stream proxy routes with live moderation re-check
  router.get('/proxy/stream/:token', mediaLimiter, (req: Request, res: Response) => {
    void handleMediaRelay(req, res, liveModerationCheck);
  });

  router.head('/proxy/stream/:token', mediaLimiter, (req: Request, res: Response) => {
    void handleMediaRelay(req, res, liveModerationCheck);
  });

  router.get('/media/:token', mediaLimiter, (req: Request, res: Response) => {
    void handleMediaRelay(req, res, liveModerationCheck);
  });

  router.head('/media/:token', mediaLimiter, (req: Request, res: Response) => {
    void handleMediaRelay(req, res, liveModerationCheck);
  });

  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 240,
  });

  const adminAuthLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxRequests: 15,
  });

  const adminApiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
  });

  router.use(apiLimiter);

  router.get('/health', (_req: Request, res: Response) => {
    const status = runtime.getStatus();
    res.json({
      ok: true,
      service: 'valora-film-web-adapter',
      timestamp: new Date().toISOString(),
      runtime: status,
    });
  });

  router.get('/network/doh-test', async (req: Request, res: Response) => {
    const dohConfig = parseDohConfigFromHeaders(req.headers);
    const domain =
      typeof req.query.domain === 'string' && req.query.domain.trim()
        ? req.query.domain.trim()
        : 'cloudflare.com';
    const result = await testDohResolution(dohConfig, domain);
    res.json({
      ok: true,
      result,
    });
  });

  router.get('/providers', (req: Request, res: Response) => {
    if (req.query.refresh === '1') {
      runtime.refresh();
      rawCatalogCache.clear();
      rawSearchCache.clear();
      rawMetaCache.clear();
    }

    const { status, providers } = runtime.getEnabledProviders();
    res.json({
      ok: true,
      runtime: status,
      providers,
    });
  });

  router.get('/moderation/metrics', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      metrics: moderation.getMetrics(),
      indexPlans: moderation.explainIndexPlans(),
      migration: moderation.repository.migrationSummary,
    });
  });

  // Batch revalidation for client-stored Watch History, Watchlist/Favorites, and Downloads
  router.post('/moderation/validate-batch', (req: Request, res: Response) => {
    const parsed = moderationValidateBatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_INPUT',
        message: parsed.error.issues[0]?.message || 'Daftar validasi moderasi tidak valid.',
      });
      return;
    }

    const results = moderation.validateSavedItemsBatch(parsed.data.items);
    res.json({
      ok: true,
      results,
    });
  });

  // Shared fail-closed handler for Catalog, Homepage, Genre filters, and Discovery lists
  const handleCatalogOrDiscovery = async (
    req: Request,
    res: Response,
    section: 'catalog' | 'recommendations' | 'trending' | 'popular' | 'latest'
  ) => {
    const parsed = catalogQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_INPUT',
        message: parsed.error.issues[0]?.message || 'Parameter katalog tidak valid.',
      });
      return;
    }

    const { provider, filter, page, limit } = parsed.data;
    const requestedFilter = typeof req.query.filter === 'string' ? (filter ?? '') : undefined;

    if (requestedFilter && moderation.isCategoryFilterBlocked(requestedFilter)) {
      res.status(403).json({
        ok: false,
        code: 'CONTENT_BLOCKED',
        message: 'Kategori atau filter yang diminta tidak diizinkan oleh kebijakan moderasi konten.',
      });
      return;
    }

    try {
      const definitions = await runtime.getCatalogDefinitions(provider);
      const safeCatalog = moderation.filterCatalogDefinitions(definitions.catalog);
      const safeGenres = moderation.filterCatalogDefinitions(definitions.genres);

      let effectiveFilter =
        requestedFilter !== undefined ? requestedFilter : (safeCatalog[0]?.filter ?? '');
      let matchedLabel: string | undefined =
        safeCatalog.find((item) => item.filter === effectiveFilter)?.title ??
        safeGenres.find((item) => item.filter === effectiveFilter)?.title;

      // For discovery aliases, try matching a relevant safe provider section if no filter was supplied
      if (requestedFilter === undefined && section !== 'catalog' && safeCatalog.length > 0) {
        const prioritizedMatchers: Record<Exclude<typeof section, 'catalog'>, RegExp[]> = {
          recommendations: [/recommend|featured|pilihan/i, /top|best|popular/i],
          trending: [/trend|hot|viral/i, /popular|top|best|featured/i, /latest|new|recent|terbaru/i],
          popular: [/popular|top|most/i, /trend|featured/i],
          latest: [/latest|new|recent|terbaru/i, /release|update/i],
        };
        let matched: CatalogItem | undefined;
        for (const pattern of prioritizedMatchers[section]) {
          matched = safeCatalog.find(
            (item) => pattern.test(item.title) || pattern.test(item.filter)
          );
          if (matched) break;
        }
        const chosen = matched ?? safeCatalog[0];
        effectiveFilter = chosen.filter;
        matchedLabel = chosen.title;
      }

      if (effectiveFilter && moderation.isCategoryFilterBlocked(effectiveFilter)) {
        res.status(403).json({
          ok: false,
          code: 'CONTENT_BLOCKED',
          message: 'Kategori konten ini diblokir oleh kebijakan moderasi.',
        });
        return;
      }

      const cacheKey = `catalog:${provider}:${effectiveFilter}:${page}`;
      let rawEntry = rawCatalogCache.get(cacheKey);
      if (!rawEntry) {
        const rawPosts = await runtime.getPosts({
          providerId: provider,
          filter: effectiveFilter,
          page,
        });

        const sanitizedPosts = rawPosts
          .map((p) => sanitizePost(p, provider))
          .filter((p): p is Post => p !== null);

        rawEntry = {
          catalog: safeCatalog,
          genres: safeGenres,
          posts: sanitizedPosts,
        };
        rawCatalogCache.set(cacheKey, rawEntry);
      }

      // Live non-blocking fail-closed content moderation filter (L1 cache + indexed SQLite only)
      const safety = moderation.filterPosts(provider, rawEntry.posts, effectiveFilter);
      const paginatedPosts = safety.approved.slice(0, limit);

      res.setHeader('X-Moderation-Filter-Ms', safety.filterDurationMs.toFixed(3));
      res.json({
        ok: true,
        section,
        provider,
        filter: effectiveFilter,
        filterLabel: matchedLabel,
        page,
        limit,
        catalog: safeCatalog,
        genres: safeGenres,
        posts: paginatedPosts,
        pagination: {
          page,
          limit,
          returned: paginatedPosts.length,
          totalApproved: safety.approvedCount,
          totalRaw: safety.totalInput,
          hasNextPage: rawEntry.posts.length >= limit || safety.approvedCount > limit,
        },
        moderation: {
          approvedCount: safety.approvedCount,
          pendingCount: safety.pendingCount,
          restrictedCount: safety.restrictedCount,
          blockedCount: safety.blockedCount,
          needsRecheckCount: safety.needsRecheckCount,
          errorCount: safety.needsRecheckCount,
          enqueuedCount: safety.enqueuedCount,
          filterDurationMs: Number(safety.filterDurationMs.toFixed(3)),
        },
      });
    } catch (error) {
      handleApiError(res, error, `GET /api/${section} (${provider})`);
    }
  };

  router.get('/catalog', (req, res) => void handleCatalogOrDiscovery(req, res, 'catalog'));
  router.get(
    '/recommendations',
    (req, res) => void handleCatalogOrDiscovery(req, res, 'recommendations')
  );
  router.get('/trending', (req, res) => void handleCatalogOrDiscovery(req, res, 'trending'));
  router.get('/popular', (req, res) => void handleCatalogOrDiscovery(req, res, 'popular'));
  router.get('/latest', (req, res) => void handleCatalogOrDiscovery(req, res, 'latest'));

  router.get('/search', async (req: Request, res: Response) => {
    const parsed = searchQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_INPUT',
        message: parsed.error.issues[0]?.message || 'Parameter pencarian tidak valid.',
      });
      return;
    }

    const { provider, q, page, limit } = parsed.data;

    // Strict fail-closed policy on explicitly adult/sexual search queries
    if (moderation.isSearchQueryBlocked(q)) {
      res.setHeader('X-Moderation-Filter-Ms', '0.010');
      res.json({
        ok: true,
        provider,
        query: q,
        page,
        limit,
        posts: [],
        pagination: {
          page,
          limit,
          returned: 0,
          totalApproved: 0,
          totalRaw: 0,
          hasNextPage: false,
        },
        moderation: {
          approvedCount: 0,
          pendingCount: 0,
          restrictedCount: 0,
          blockedCount: 0,
          needsRecheckCount: 0,
          errorCount: 0,
          enqueuedCount: 0,
          blockedQuery: true,
          filterDurationMs: 0.01,
        },
      });
      return;
    }

    try {
      const cacheKey = `search:${provider}:${q.toLowerCase()}:${page}`;
      let rawPosts = rawSearchCache.get(cacheKey);
      if (!rawPosts) {
        const fetched = await runtime.getSearchPosts({
          providerId: provider,
          searchQuery: q,
          page,
        });
        rawPosts = fetched
          .map((p) => sanitizePost(p, provider))
          .filter((p): p is Post => p !== null);
        rawSearchCache.set(cacheKey, rawPosts);
      }

      const safety = moderation.filterPosts(provider, rawPosts);
      const paginatedPosts = safety.approved.slice(0, limit);

      res.setHeader('X-Moderation-Filter-Ms', safety.filterDurationMs.toFixed(3));
      res.json({
        ok: true,
        provider,
        query: q,
        page,
        limit,
        posts: paginatedPosts,
        pagination: {
          page,
          limit,
          returned: paginatedPosts.length,
          totalApproved: safety.approvedCount,
          totalRaw: safety.totalInput,
          hasNextPage: rawPosts.length >= limit || safety.approvedCount > limit,
        },
        moderation: {
          approvedCount: safety.approvedCount,
          pendingCount: safety.pendingCount,
          restrictedCount: safety.restrictedCount,
          blockedCount: safety.blockedCount,
          needsRecheckCount: safety.needsRecheckCount,
          errorCount: safety.needsRecheckCount,
          enqueuedCount: safety.enqueuedCount,
          filterDurationMs: Number(safety.filterDurationMs.toFixed(3)),
        },
      });
    } catch (error) {
      handleApiError(res, error, `GET /api/search (${provider})`);
    }
  });

  router.get('/meta', async (req: Request, res: Response) => {
    const parsed = metaQuerySchema.safeParse(req.query);
    if (!parsed.success || !isSafeProviderLink(parsed.data.link)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_INPUT',
        message: 'Parameter link konten tidak valid atau tidak diizinkan.',
      });
      return;
    }

    const { provider, link } = parsed.data;
    const cacheKey = `meta:${provider}:${link}`;

    try {
      let meta = rawMetaCache.get(cacheKey);
      if (!meta) {
        const rawInfo = await runtime.getMeta({ providerId: provider, link });
        meta = sanitizeInfo(rawInfo);
        rawMetaCache.set(cacheKey, meta);
      }

      const verdict = moderation.checkMeta(provider, link, meta);
      res.setHeader('X-Moderation-Filter-Ms', verdict.filterDurationMs.toFixed(3));

      if (!verdict.allowed) {
        if (verdict.httpStatus === 403) {
          res.status(403).json({
            ok: false,
            code: verdict.code,
            status: verdict.status,
            message: 'Konten ini tidak tersedia karena tidak memenuhi kebijakan keamanan konten.',
          });
          return;
        }

        res.status(202).json({
          ok: false,
          code: 'CONTENT_PENDING_MODERATION',
          status: verdict.status,
          message:
            'Keamanan konten sedang diverifikasi di latar belakang. Silakan muat ulang sebentar.',
        });
        return;
      }

      res.json({
        ok: true,
        provider,
        link,
        contentId: verdict.contentId,
        meta,
      });
    } catch (error) {
      handleApiError(res, error, `GET /api/meta (${provider})`);
    }
  });

  router.get('/episodes', async (req: Request, res: Response) => {
    const parsed = episodesQuerySchema.safeParse(req.query);
    if (
      !parsed.success ||
      !isSafeProviderLink(parsed.data.url) ||
      (parsed.data.contentLink && !isSafeProviderLink(parsed.data.contentLink))
    ) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_INPUT',
        message: 'Parameter url episode tidak valid atau tidak diizinkan.',
      });
      return;
    }

    const { provider, url, contentLink } = parsed.data;

    // Strict fail-closed parent moderation verification BEFORE contacting provider
    const verdict = moderation.verifyEpisodeEndpointAccess(provider, url, contentLink);
    res.setHeader('X-Moderation-Filter-Ms', verdict.filterDurationMs.toFixed(3));
    if (!verdict.allowed || !verdict.contentId) {
      res.status(verdict.httpStatus).json({
        ok: false,
        code: verdict.code,
        status: verdict.status,
        message:
          verdict.httpStatus === 403
            ? 'Daftar episode ditolak karena konten belum disetujui atau diblokir oleh kebijakan moderasi.'
            : 'Konten induk masih dalam proses verifikasi moderasi. Coba lagi sebentar.',
      });
      return;
    }

    try {
      const rawEpisodes = await runtime.getEpisodes({ providerId: provider, url });
      const sanitizedEpisodes = rawEpisodes
        .map(sanitizeEpisode)
        .filter((ep): ep is EpisodeLink => ep !== null);

      const safeEpisodes = moderation.filterEpisodes(provider, verdict.contentId, sanitizedEpisodes);

      res.json({
        ok: true,
        provider,
        url,
        contentId: verdict.contentId,
        episodes: safeEpisodes,
      });
    } catch (error) {
      handleApiError(res, error, `GET /api/episodes (${provider})`);
    }
  });

  router.get('/streams', async (req: Request, res: Response) => {
    const parsed = streamsQuerySchema.safeParse(req.query);
    if (
      !parsed.success ||
      !isSafeProviderLink(parsed.data.link) ||
      (parsed.data.contentLink && !isSafeProviderLink(parsed.data.contentLink))
    ) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_INPUT',
        message: 'Parameter link stream tidak valid atau tidak diizinkan.',
      });
      return;
    }

    const { provider, link, contentLink, type } = parsed.data;

    // Strict fail-closed verification BEFORE resolving streams or issuing playback tokens
    const verdict = moderation.verifyStreamEndpointAccess(provider, link, contentLink);
    res.setHeader('X-Moderation-Filter-Ms', verdict.filterDurationMs.toFixed(3));
    if (!verdict.allowed || !verdict.contentId) {
      res.status(verdict.httpStatus).json({
        ok: false,
        code: verdict.code,
        status: verdict.status,
        message:
          verdict.httpStatus === 403
            ? 'Pemutaran ditolak karena konten diblokir atau belum disetujui oleh sistem moderasi.'
            : 'Konten sedang dalam proses moderasi. Silakan coba lagi beberapa saat.',
      });
      return;
    }

    try {
      const rawStreams = await runtime.getStream({
        providerId: provider,
        link,
        type,
      });

      const streams = rawStreams
        .map((s) => sanitizeStream(s, verdict.contentId!))
        .filter((s): s is SafeStream => s !== null);

      res.json({
        ok: true,
        provider,
        link,
        type,
        contentId: verdict.contentId,
        streams,
      });
    } catch (error) {
      handleApiError(res, error, `GET /api/streams (${provider})`);
    }
  });

  // ===========================================================================
  // Admin Authentication & Moderation Management API (Protected & Audited)
  // ===========================================================================

  router.get('/admin/auth/status', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      ...moderation.adminAuth.getAuthMode(),
    });
  });

  router.post('/admin/auth/setup', adminAuthLimiter, (req: Request, res: Response) => {
    const parsed = adminPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_INPUT',
        message: parsed.error.issues[0]?.message || 'Password wajib diisi.',
      });
      return;
    }

    const result = moderation.adminAuth.claimInitialPassword(parsed.data.password);
    if (!result.ok) {
      res.status(400).json({
        ok: false,
        code: 'ADMIN_SETUP_REJECTED',
        message: result.error || 'Gagal menyiapkan password admin.',
      });
      return;
    }

    const session = moderation.adminAuth.issueToken('admin');
    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      message: 'Password admin berhasil disimpan. Anda telah masuk ke dashboard moderasi.',
    });
  });

  router.post('/admin/auth/login', adminAuthLimiter, (req: Request, res: Response) => {
    const parsed = adminPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_INPUT',
        message: parsed.error.issues[0]?.message || 'Password wajib diisi.',
      });
      return;
    }

    const mode = moderation.adminAuth.getAuthMode();
    if (mode.setupRequired) {
      res.status(409).json({
        ok: false,
        code: 'ADMIN_SETUP_REQUIRED',
        message: 'Akun admin belum dikonfigurasi. Lakukan setup password admin terlebih dahulu.',
      });
      return;
    }

    if (!moderation.adminAuth.verifyPassword(parsed.data.password)) {
      res.status(401).json({
        ok: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Password admin tidak valid.',
      });
      return;
    }

    const session = moderation.adminAuth.issueToken('admin');
    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
    });
  });

  router.post(
    '/admin/auth/logout',
    moderation.adminAuth.requireAdminMiddleware,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      moderation.adminAuth.revokeToken(token);
      res.json({ ok: true });
    }
  );

  router.get(
    '/admin/moderation/records',
    adminApiLimiter,
    moderation.adminAuth.requireAdminMiddleware,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const parsed = adminModerationListQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_INPUT',
          message: parsed.error.issues[0]?.message || 'Parameter daftar moderasi tidak valid.',
        });
        return;
      }

      const data = moderation.adminListRecords(parsed.data);
      res.json({
        ok: true,
        ...data,
        page: parsed.data.page,
        limit: parsed.data.limit,
      });
    }
  );

  router.get(
    '/admin/moderation/records/:contentId',
    adminApiLimiter,
    moderation.adminAuth.requireAdminMiddleware,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const contentId = decodeURIComponent(String(req.params.contentId || '')).trim();
      if (!contentId || contentId.length > 160) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_INPUT',
          message: 'Content ID tidak valid.',
        });
        return;
      }

      const detail = moderation.adminGetRecordDetail(contentId);
      if (!detail) {
        res.status(404).json({
          ok: false,
          code: 'CONTENT_NOT_FOUND',
          message: 'Rekaman moderasi tidak ditemukan.',
        });
        return;
      }

      res.json({
        ok: true,
        ...detail,
      });
    }
  );

  router.get(
    '/admin/moderation/history',
    adminApiLimiter,
    moderation.adminAuth.requireAdminMiddleware,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
      res.json({
        ok: true,
        history: moderation.adminGetRecentHistory(limit),
      });
    }
  );

  router.get(
    '/admin/moderation/metrics',
    adminApiLimiter,
    moderation.adminAuth.requireAdminMiddleware,
    (_req: AuthenticatedAdminRequest, res: Response) => {
      res.json({
        ok: true,
        metrics: moderation.getMetrics(),
        indexPlans: moderation.explainIndexPlans(),
        migration: moderation.repository.migrationSummary,
      });
    }
  );

  router.post(
    '/admin/moderation/records/:contentId/approve',
    adminApiLimiter,
    moderation.adminAuth.requireAdminMiddleware,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const contentId = decodeURIComponent(String(req.params.contentId || '')).trim();
      const parsed = adminActionBodySchema.safeParse(req.body ?? {});
      if (!contentId || !parsed.success) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_INPUT',
          message: 'Permintaan approve tidak valid.',
        });
        return;
      }

      const result = moderation.adminApprove(
        contentId,
        req.adminActor || 'admin',
        parsed.data.note || parsed.data.reason
      );
      if (!result.ok) {
        const statusCode = result.code === 'POLICY_OVERRIDE_FORBIDDEN' ? 403 : 404;
        res.status(statusCode).json(result);
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/admin/moderation/records/:contentId/block',
    adminApiLimiter,
    moderation.adminAuth.requireAdminMiddleware,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const contentId = decodeURIComponent(String(req.params.contentId || '')).trim();
      const parsed = adminActionBodySchema.safeParse(req.body ?? {});
      if (!contentId || !parsed.success) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_INPUT',
          message: 'Permintaan block tidak valid.',
        });
        return;
      }

      const result = moderation.adminBlock(
        contentId,
        req.adminActor || 'admin',
        parsed.data.reason || parsed.data.note,
        parsed.data.flags
      );
      if (!result.ok) {
        res.status(404).json(result);
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/admin/moderation/records/:contentId/recheck',
    adminApiLimiter,
    moderation.adminAuth.requireAdminMiddleware,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const contentId = decodeURIComponent(String(req.params.contentId || '')).trim();
      const parsed = adminActionBodySchema.safeParse(req.body ?? {});
      if (!contentId || !parsed.success) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_INPUT',
          message: 'Permintaan recheck tidak valid.',
        });
        return;
      }

      const result = moderation.adminTriggerRecheck(
        contentId,
        req.adminActor || 'admin',
        parsed.data.reason || parsed.data.note
      );
      if (!result.ok) {
        res.status(404).json(result);
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/admin/moderation/emergency-block',
    adminApiLimiter,
    moderation.adminAuth.requireAdminMiddleware,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const parsed = adminEmergencyBlockSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_INPUT',
          message: parsed.error.issues[0]?.message || 'Parameter emergency block tidak valid.',
        });
        return;
      }

      if (parsed.data.link && !isSafeProviderLink(parsed.data.link)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_INPUT',
          message: 'Format link tidak valid.',
        });
        return;
      }

      const result = moderation.adminEmergencyBlock({
        ...parsed.data,
        actor: req.adminActor || 'admin',
      });
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/admin/moderation/cleanup-cache',
    adminApiLimiter,
    moderation.adminAuth.requireAdminMiddleware,
    (req: AuthenticatedAdminRequest, res: Response) => {
      const result = moderation.adminCleanupCachesAndReevaluate(req.adminActor || 'admin');
      res.json(result);
    }
  );

  return router;
}
