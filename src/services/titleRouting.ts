import { normalizeCastCode } from '../types/cast';
import type { AppRoute } from '../types/valora';

const IMDB_ROUTE_CACHE_KEY = 'simply_imdb_routes_v1';
const PROVIDER_STORAGE_KEY = 'valora_active_provider_v1';
const MAX_CACHED_ROUTES = 250;

export const IMDB_ID_PATTERN = /^tt\d{5,12}$/i;

export interface CachedImdbRouteEntry {
  imdbId: string;
  provider: string;
  link: string;
  title?: string;
  image?: string;
  updatedAt: number;
}

interface StoredImdbRouteCache {
  byImdb: Record<string, CachedImdbRouteEntry>;
  byProviderImdb: Record<string, CachedImdbRouteEntry>;
  linkToImdb: Record<string, string>;
}

const EMPTY_CACHE: StoredImdbRouteCache = {
  byImdb: {},
  byProviderImdb: {},
  linkToImdb: {},
};

export function normalizeImdbId(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toLowerCase();
  return IMDB_ID_PATTERN.test(trimmed) ? trimmed : undefined;
}

export function readStoredProviderId(): string {
  if (typeof window === 'undefined') return 'valorafilm';
  try {
    const raw = window.localStorage.getItem(PROVIDER_STORAGE_KEY);
    if (!raw) return 'valorafilm';
    const parsed = JSON.parse(raw);
    return typeof parsed === 'string' && parsed.trim() ? parsed.trim() : 'valorafilm';
  } catch {
    return 'valorafilm';
  }
}

function readCache(): StoredImdbRouteCache {
  if (typeof window === 'undefined') return EMPTY_CACHE;
  try {
    const raw = window.localStorage.getItem(IMDB_ROUTE_CACHE_KEY);
    if (!raw) return EMPTY_CACHE;
    const parsed = JSON.parse(raw) as Partial<StoredImdbRouteCache>;
    return {
      byImdb: parsed.byImdb && typeof parsed.byImdb === 'object' ? parsed.byImdb : {},
      byProviderImdb:
        parsed.byProviderImdb && typeof parsed.byProviderImdb === 'object'
          ? parsed.byProviderImdb
          : {},
      linkToImdb:
        parsed.linkToImdb && typeof parsed.linkToImdb === 'object' ? parsed.linkToImdb : {},
    };
  } catch {
    return EMPTY_CACHE;
  }
}

function writeCache(cache: StoredImdbRouteCache): void {
  if (typeof window === 'undefined') return;
  try {
    const pruneRecord = <T extends { updatedAt?: number }>(
      rec: Record<string, T>,
      limit: number
    ): Record<string, T> => {
      const entries = Object.entries(rec);
      if (entries.length <= limit) return rec;
      entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
      return Object.fromEntries(entries.slice(0, limit));
    };

    const pruned: StoredImdbRouteCache = {
      byImdb: pruneRecord(cache.byImdb, MAX_CACHED_ROUTES),
      byProviderImdb: pruneRecord(cache.byProviderImdb, MAX_CACHED_ROUTES * 2),
      linkToImdb: Object.fromEntries(Object.entries(cache.linkToImdb).slice(-MAX_CACHED_ROUTES * 2)),
    };

    window.localStorage.setItem(IMDB_ROUTE_CACHE_KEY, JSON.stringify(pruned));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function cacheImdbRouteMapping(
  rawImdbId: string,
  entry: { provider: string; link: string; title?: string; image?: string }
): void {
  const imdbId = normalizeImdbId(rawImdbId);
  if (!imdbId || !entry.provider || !entry.link) return;

  const cache = readCache();
  const record: CachedImdbRouteEntry = {
    imdbId,
    provider: entry.provider,
    link: entry.link,
    title: entry.title,
    image: entry.image,
    updatedAt: Date.now(),
  };

  cache.byImdb[imdbId] = record;
  cache.byProviderImdb[`${entry.provider}::${imdbId}`] = record;
  cache.linkToImdb[`${entry.provider}::${entry.link}`] = imdbId;
  writeCache(cache);
}

export function getImdbByContentLink(provider: string, link: string): string | undefined {
  if (!provider || !link) return undefined;
  const cache = readCache();
  return normalizeImdbId(cache.linkToImdb[`${provider}::${link}`]);
}

export function getContentMappingByImdb(
  rawImdbId: string,
  preferredProvider?: string
): CachedImdbRouteEntry | undefined {
  const imdbId = normalizeImdbId(rawImdbId);
  if (!imdbId) return undefined;
  const cache = readCache();
  if (preferredProvider) {
    const exact = cache.byProviderImdb[`${preferredProvider}::${imdbId}`];
    if (exact) return exact;
  }
  return cache.byImdb[imdbId];
}

export function buildCanonicalTitleUrl(imdbId: string, provider?: string): string {
  const normalized = normalizeImdbId(imdbId);
  if (!normalized) return '/';
  const suffix =
    provider && provider !== 'valorafilm'
      ? `?provider=${encodeURIComponent(provider)}`
      : '';
  return `/title/${normalized}${suffix}`;
}

export function buildUrlForRoute(route: AppRoute): string {
  switch (route.view) {
    case 'home':
      return '/';
    case 'catalog': {
      const qs = new URLSearchParams();
      if (route.filter) qs.set('filter', route.filter);
      if (route.label) qs.set('label', route.label);
      const query = qs.toString();
      return query ? `/catalog?${query}` : '/catalog';
    }
    case 'search': {
      const qs = new URLSearchParams();
      if (route.initialQuery) qs.set('q', route.initialQuery);
      const query = qs.toString();
      return query ? `/search?${query}` : '/search';
    }
    case 'mylist':
      return '/mylist';
    case 'downloads':
      return '/downloads';
    case 'settings':
      return '/settings';
    case 'cast-receiver':
      return route.code ? `/?cast=${encodeURIComponent(route.code)}` : '/?cast=1';
    case 'detail': {
      const imdbId =
        normalizeImdbId(route.imdbId) ||
        getImdbByContentLink(route.provider, route.link);
      if (imdbId) {
        return buildCanonicalTitleUrl(imdbId, route.provider);
      }
      const qs = new URLSearchParams();
      if (route.provider) qs.set('provider', route.provider);
      if (route.link) qs.set('link', route.link);
      return `/title/item?${qs.toString()}`;
    }
    case 'watch': {
      const imdbId =
        normalizeImdbId(route.imdbId) ||
        getImdbByContentLink(route.provider, route.contentLink);
      if (imdbId) {
        const suffix =
          route.provider && route.provider !== 'valorafilm'
            ? `?provider=${encodeURIComponent(route.provider)}`
            : '';
        return `/title/${imdbId}/watch${suffix}`;
      }
      const qs = new URLSearchParams();
      if (route.provider) qs.set('provider', route.provider);
      if (route.contentLink) qs.set('link', route.contentLink);
      return `/title/watch?${qs.toString()}`;
    }
  }
}

export function parseLocationToRoute(
  loc: Pick<Location, 'pathname' | 'search'>,
  savedProviderId: string,
  historyState?: unknown
): AppRoute {
  const params = new URLSearchParams(loc.search);

  // Preserve Cast Receiver deep link (?cast=CODE)
  if (params.has('cast')) {
    const rawCode = params.get('cast') || '';
    const normalized = normalizeCastCode(rawCode);
    return {
      view: 'cast-receiver',
      code: normalized.length >= 4 ? normalized : undefined,
    };
  }

  // If browser popstate includes a full serialized AppRoute for watch/detail, verify it matches URL
  const stateRoute =
    historyState &&
    typeof historyState === 'object' &&
    'valoraRoute' in historyState &&
    (historyState as { valoraRoute?: unknown }).valoraRoute &&
    typeof (historyState as { valoraRoute?: unknown }).valoraRoute === 'object'
      ? ((historyState as { valoraRoute: AppRoute }).valoraRoute)
      : undefined;

  const cleanPath = loc.pathname.replace(/\/+$/, '') || '/';

  // IMDb title route: /title/tt13443470 or /title/tt13443470/watch
  const imdbMatch = cleanPath.match(/^\/title\/(tt\d{5,12})(?:\/(watch))?$/i);
  if (imdbMatch) {
    const imdbId = imdbMatch[1].toLowerCase();
    const isWatchSubpath = Boolean(imdbMatch[2]);
    const providerParam = params.get('provider')?.trim();

    if (
      isWatchSubpath &&
      stateRoute &&
      stateRoute.view === 'watch' &&
      stateRoute.playLink
    ) {
      return {
        ...stateRoute,
        imdbId,
      };
    }

    const preferredProvider = providerParam || savedProviderId || 'valorafilm';
    const cached = getContentMappingByImdb(imdbId, preferredProvider);

    // Only reuse cached link if it matches the requested provider (when explicitly specified)
    const canReuseCached =
      cached && (!providerParam || cached.provider === providerParam);

    return {
      view: 'detail',
      provider: providerParam || (canReuseCached ? cached.provider : preferredProvider),
      link: canReuseCached ? cached.link : '',
      imdbId,
      title: canReuseCached ? cached.title : undefined,
      image: canReuseCached ? cached.image : undefined,
    };
  }

  // Fallback detail route when a title had no IMDb ID
  if (cleanPath === '/title/item') {
    const provider = params.get('provider')?.trim() || savedProviderId || 'valorafilm';
    const link = params.get('link')?.trim() || '';
    if (link) {
      return {
        view: 'detail',
        provider,
        link,
        imdbId: getImdbByContentLink(provider, link),
      };
    }
    return { view: 'home' };
  }

  if (cleanPath === '/title/watch') {
    if (stateRoute && stateRoute.view === 'watch' && stateRoute.playLink) {
      return stateRoute;
    }
    const provider = params.get('provider')?.trim() || savedProviderId || 'valorafilm';
    const link = params.get('link')?.trim() || '';
    if (link) {
      return {
        view: 'detail',
        provider,
        link,
        imdbId: getImdbByContentLink(provider, link),
      };
    }
    return { view: 'home' };
  }

  if (cleanPath === '/catalog') {
    return {
      view: 'catalog',
      filter: params.get('filter') || undefined,
      label: params.get('label') || undefined,
    };
  }

  if (cleanPath === '/search') {
    return {
      view: 'search',
      initialQuery: params.get('q') || undefined,
    };
  }

  if (cleanPath === '/mylist') return { view: 'mylist' };
  if (cleanPath === '/downloads') return { view: 'downloads' };
  if (cleanPath === '/settings') return { view: 'settings' };

  return { view: 'home' };
}
