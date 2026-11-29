import express, { Router, type Request, type Response } from 'express';
import { registerAllowedStreamUrl } from './streamAllowlist.js';
import { handleMediaRelay, mediaRegistry } from './mediaRelay.ts';
import {
  parseDohConfigFromHeaders,
  runWithDohConfig,
  testDohResolution,
} from './dnsResolver.ts';
import {
  buildFallbackInfoFromCinemeta,
  deriveTitleFromLinkSlug,
  extractImdbIdFromInfo,
  fetchCinemetaByImdbId,
  lookupImdbIdByTitle,
  scoreProviderPostMatch,
} from './imdbService.ts';
import {
  catalogQuerySchema,
  createRateLimiter,
  episodesQuerySchema,
  imdbIdParamSchema,
  isSafeProviderLink,
  metaQuerySchema,
  sanitizeImageUrl,
  sanitizeMediaUrl,
  searchQuerySchema,
  streamsQuerySchema,
  titleLookupQuerySchema,
  TtlCache,
} from './security.ts';
import { providerRuntime, ProviderRuntimeError } from './providerRuntime.ts';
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
 * Registers valid stream & subtitle URLs inside the server-side media relay
 * so headers and CORS are handled reliably without exposing private hosts.
 */
function sanitizeStream(stream: Stream): SafeStream | null {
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
  });
  if (!mediaToken) return null;
  registerAllowedStreamUrl(safeUrl, streamHeaders);

  const subtitles = Array.isArray(stream.subtitles)
    ? stream.subtitles
        .map((sub) => {
          const uri = sanitizeMediaUrl(sub.uri || sub.url);
          if (!uri) return null;
          const subToken = mediaRegistry.register({
            url: uri,
            headers: streamHeaders,
            kind: 'subtitle',
          });
          if (!subToken) return null;
          registerAllowedStreamUrl(uri, streamHeaders);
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
  const runtime = deps.runtime ?? providerRuntime;

  const rawCatalogCache = new TtlCache<CachedRawCatalog>(cacheTtlMs, 200);
  const rawSearchCache = new TtlCache<Post[]>(cacheTtlMs, 200);
  const rawMetaCache = new TtlCache<Info>(cacheTtlMs * 2, 200);
  const imdbLinkCache = new TtlCache<{ provider: string; link: string }>(
    Math.max(cacheTtlMs * 20, 60 * 60 * 1000),
    1000
  );

  const enrichAndCacheMeta = async (
    provider: string,
    link: string,
    rawInfo: Info,
    titleHint?: string
  ): Promise<Info> => {
    const sanitized = sanitizeInfo(rawInfo);
    let imdbId = extractImdbIdFromInfo(sanitized, link);
    const lookupTitle =
      sanitized.title ||
      (titleHint && titleHint.trim()) ||
      deriveTitleFromLinkSlug(link);
    if (!imdbId && lookupTitle) {
      imdbId = await lookupImdbIdByTitle(lookupTitle, sanitized.type);
    }
    const enriched: Info = imdbId ? { ...sanitized, imdbId } : sanitized;
    rawMetaCache.set(`meta:${provider}:${link}`, enriched);
    if (imdbId) {
      imdbLinkCache.set(`${provider}:${imdbId}`, { provider, link });
      imdbLinkCache.set(`any:${imdbId}`, { provider, link });
    }
    return enriched;
  };

  // Explicit CORS middleware (strict origin allowlist)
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
      'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Valora-Stream-Format'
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

  // Token-scoped server-side stream proxy routes
  router.get('/proxy/stream/:token', mediaLimiter, (req: Request, res: Response) => {
    void handleMediaRelay(req, res);
  });

  router.head('/proxy/stream/:token', mediaLimiter, (req: Request, res: Response) => {
    void handleMediaRelay(req, res);
  });

  router.get('/media/:token', mediaLimiter, (req: Request, res: Response) => {
    void handleMediaRelay(req, res);
  });

  router.head('/media/:token', mediaLimiter, (req: Request, res: Response) => {
    void handleMediaRelay(req, res);
  });

  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 240,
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

  // Shared handler for Catalog, Homepage, Genre filters, and Discovery lists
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

    try {
      const definitions = await runtime.getCatalogDefinitions(provider);
      const catalog = definitions.catalog;
      const genres = definitions.genres;

      let effectiveFilter =
        requestedFilter !== undefined ? requestedFilter : (catalog[0]?.filter ?? '');
      let matchedLabel: string | undefined =
        catalog.find((item) => item.filter === effectiveFilter)?.title ??
        genres.find((item) => item.filter === effectiveFilter)?.title;

      // For discovery aliases, try matching a relevant provider section if no filter was supplied
      if (requestedFilter === undefined && section !== 'catalog' && catalog.length > 0) {
        const prioritizedMatchers: Record<Exclude<typeof section, 'catalog'>, RegExp[]> = {
          recommendations: [/recommend|featured|pilihan/i, /top|best|popular/i],
          trending: [/trend|hot|viral/i, /popular|top|best|featured/i, /latest|new|recent|terbaru/i],
          popular: [/popular|top|most/i, /trend|featured/i],
          latest: [/latest|new|recent|terbaru/i, /release|update/i],
        };
        let matched: CatalogItem | undefined;
        for (const pattern of prioritizedMatchers[section]) {
          matched = catalog.find(
            (item) => pattern.test(item.title) || pattern.test(item.filter)
          );
          if (matched) break;
        }
        const chosen = matched ?? catalog[0];
        effectiveFilter = chosen.filter;
        matchedLabel = chosen.title;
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
          catalog,
          genres,
          posts: sanitizedPosts,
        };
        rawCatalogCache.set(cacheKey, rawEntry);
      }

      const paginatedPosts = rawEntry.posts.slice(0, limit);

      res.json({
        ok: true,
        section,
        provider,
        filter: effectiveFilter,
        filterLabel: matchedLabel,
        page,
        limit,
        catalog,
        genres,
        posts: paginatedPosts,
        pagination: {
          page,
          limit,
          returned: paginatedPosts.length,
          totalRaw: rawEntry.posts.length,
          hasNextPage: rawEntry.posts.length >= limit,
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

      const paginatedPosts = rawPosts.slice(0, limit);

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
          totalRaw: rawPosts.length,
          hasNextPage: rawPosts.length >= limit,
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

    const { provider, link, title: titleHint } = parsed.data;
    const cacheKey = `meta:${provider}:${link}`;

    try {
      let meta = rawMetaCache.get(cacheKey);
      if (!meta) {
        const rawInfo = await runtime.getMeta({ providerId: provider, link });
        meta = await enrichAndCacheMeta(provider, link, rawInfo, titleHint);
      } else if (!meta.imdbId && (titleHint || link)) {
        const lookupTitle =
          meta.title || (titleHint && titleHint.trim()) || deriveTitleFromLinkSlug(link);
        if (lookupTitle) {
          const lateImdb = await lookupImdbIdByTitle(lookupTitle, meta.type);
          if (lateImdb) {
            meta = { ...meta, imdbId: lateImdb };
            rawMetaCache.set(cacheKey, meta);
            imdbLinkCache.set(`${provider}:${lateImdb}`, { provider, link });
            imdbLinkCache.set(`any:${lateImdb}`, { provider, link });
          }
        }
      } else if (meta.imdbId) {
        imdbLinkCache.set(`${provider}:${meta.imdbId}`, { provider, link });
        imdbLinkCache.set(`any:${meta.imdbId}`, { provider, link });
      }

      res.json({
        ok: true,
        provider,
        link,
        meta,
      });
    } catch (error) {
      handleApiError(res, error, `GET /api/meta (${provider})`);
    }
  });

  // Direct IMDb title resolution endpoint for shareable /title/tt13443470 URLs
  router.get('/title/:imdbId', async (req: Request, res: Response) => {
    const parsedId = imdbIdParamSchema.safeParse(req.params.imdbId);
    if (!parsedId.success) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_IMDB_ID',
        message: parsedId.error.issues[0]?.message || 'Format IMDb ID tidak valid.',
      });
      return;
    }

    const parsedQuery = titleLookupQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_INPUT',
        message: parsedQuery.error.issues[0]?.message || 'Parameter provider tidak valid.',
      });
      return;
    }

    const imdbId = parsedId.data;
    const { provider } = parsedQuery.data;

    try {
      // 1. Fast path: already mapped for this provider
      const cachedMapping = imdbLinkCache.get(`${provider}:${imdbId}`);
      if (cachedMapping && isSafeProviderLink(cachedMapping.link)) {
        const metaCacheKey = `meta:${provider}:${cachedMapping.link}`;
        let meta = rawMetaCache.get(metaCacheKey);
        if (!meta) {
          const rawInfo = await runtime.getMeta({
            providerId: provider,
            link: cachedMapping.link,
          });
          meta = await enrichAndCacheMeta(provider, cachedMapping.link, rawInfo);
        }
        const normalizedMeta: Info = meta.imdbId ? meta : { ...meta, imdbId };
        res.json({
          ok: true,
          imdbId,
          provider,
          link: cachedMapping.link,
          matchedInProvider: true,
          meta: normalizedMeta,
        });
        return;
      }

      // 2. Fetch official title metadata from Cinemeta using the IMDb ID
      const cinemeta = await fetchCinemetaByImdbId(imdbId);
      if (!cinemeta) {
        res.status(404).json({
          ok: false,
          code: 'IMDB_NOT_FOUND',
          message: `Judul dengan IMDb ID ${imdbId} tidak ditemukan.`,
        });
        return;
      }

      // 3. Special native-IMDb provider (Torrentio accepts IMDb payload directly)
      if (provider.toLowerCase() === 'torrentio') {
        try {
          const directLink = JSON.stringify({ imdbId, type: cinemeta.type });
          const rawInfo = await runtime.getMeta({ providerId: provider, link: directLink });
          const meta = await enrichAndCacheMeta(provider, directLink, {
            ...rawInfo,
            imdbId,
          });
          res.json({
            ok: true,
            imdbId,
            provider,
            link: directLink,
            matchedInProvider: true,
            meta: { ...meta, imdbId },
          });
          return;
        } catch {
          // Fall through to Cinemeta fallback below
        }
      }

      // 4. Search the requested provider using the canonical IMDb title
      let matchedLink = '';
      let matchedMeta: Info | null = null;

      try {
        const rawPosts = await runtime.getSearchPosts({
          providerId: provider,
          searchQuery: cinemeta.name,
          page: 1,
        });

        const sanitizedPosts = rawPosts
          .map((p) => sanitizePost(p, provider))
          .filter((p): p is Post => p !== null);

        const ranked = sanitizedPosts
          .map((post) => ({
            post,
            score: scoreProviderPostMatch(post, {
              title: cinemeta.name,
              year: cinemeta.year,
              type: cinemeta.type,
            }),
          }))
          .filter((item) => item.score >= 45)
          .sort((a, b) => b.score - a.score)
          .slice(0, 3);

        let fallbackCandidate: { link: string; meta: Info; score: number } | null = null;

        for (const candidate of ranked) {
          try {
            const rawInfo = await runtime.getMeta({
              providerId: provider,
              link: candidate.post.link,
            });
            const sanitized = sanitizeInfo(rawInfo);
            const extractedId = extractImdbIdFromInfo(sanitized, candidate.post.link);

            if (extractedId === imdbId) {
              matchedLink = candidate.post.link;
              matchedMeta = { ...sanitized, imdbId };
              break;
            }

            // Only keep as title-match fallback if it didn't conflict with another IMDb ID
            if (
              !extractedId &&
              candidate.score >= 70 &&
              (!fallbackCandidate || candidate.score > fallbackCandidate.score)
            ) {
              fallbackCandidate = {
                link: candidate.post.link,
                meta: {
                  ...sanitized,
                  imdbId,
                  poster: sanitized.poster || cinemeta.poster || '',
                  image: sanitized.image || cinemeta.background || cinemeta.poster || '',
                  synopsis: sanitized.synopsis || cinemeta.description || undefined,
                  rating: sanitized.rating || cinemeta.imdbRating || undefined,
                  tags: sanitized.tags && sanitized.tags.length > 0
                    ? sanitized.tags
                    : cinemeta.genres || cinemeta.genre,
                  cast: sanitized.cast && sanitized.cast.length > 0 ? sanitized.cast : cinemeta.cast,
                },
                score: candidate.score,
              };
            }
          } catch {
            // Try next candidate
          }
        }

        if (!matchedMeta && fallbackCandidate) {
          matchedLink = fallbackCandidate.link;
          matchedMeta = fallbackCandidate.meta;
        }
      } catch {
        // Provider search failed or unsupported; return Cinemeta metadata gracefully below
      }

      if (matchedMeta && matchedLink) {
        rawMetaCache.set(`meta:${provider}:${matchedLink}`, matchedMeta);
        imdbLinkCache.set(`${provider}:${imdbId}`, { provider, link: matchedLink });
        imdbLinkCache.set(`any:${imdbId}`, { provider, link: matchedLink });

        res.json({
          ok: true,
          imdbId,
          provider,
          link: matchedLink,
          matchedInProvider: true,
          meta: matchedMeta,
        });
        return;
      }

      // 5. Film exists on IMDb/Cinemeta, but not found on the current provider
      const fallbackInfo = sanitizeInfo(buildFallbackInfoFromCinemeta(cinemeta));
      res.json({
        ok: true,
        imdbId,
        provider,
        link: '',
        matchedInProvider: false,
        meta: { ...fallbackInfo, imdbId },
      });
    } catch (error) {
      handleApiError(res, error, `GET /api/title/${imdbId} (${provider})`);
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

    const { provider, url } = parsed.data;

    try {
      const rawEpisodes = await runtime.getEpisodes({ providerId: provider, url });
      const episodes = rawEpisodes
        .map(sanitizeEpisode)
        .filter((ep): ep is EpisodeLink => ep !== null);

      res.json({
        ok: true,
        provider,
        url,
        episodes,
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

    const { provider, link, type } = parsed.data;

    try {
      const rawStreams = await runtime.getStream({
        providerId: provider,
        link,
        type,
      });

      const streams = rawStreams
        .map((s) => sanitizeStream(s))
        .filter((s): s is SafeStream => s !== null);

      res.json({
        ok: true,
        provider,
        link,
        type,
        streams,
      });
    } catch (error) {
      handleApiError(res, error, `GET /api/streams (${provider})`);
    }
  });

  return router;
}
