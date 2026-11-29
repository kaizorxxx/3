import type {
  CatalogItem,
  DohProvider,
  DohTestResult,
  EpisodeLink,
  Info,
  Post,
  ProviderSummary,
  RuntimeStatus,
  SafeStream,
} from '../types/valora';
import { buildApiUrl, resolveMediaUrl } from './apiConfig';

const PREFS_STORAGE_KEY = 'valora_player_prefs_v1';

function readStoredDohHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { dohProvider?: string; customDohUrl?: string };
    const provider = typeof parsed.dohProvider === 'string' ? parsed.dohProvider.trim() : 'off';
    if (!provider || provider === 'off') return {};
    const out: Record<string, string> = {
      'X-Valora-DoH-Provider': provider,
    };
    if (provider === 'custom' && typeof parsed.customDohUrl === 'string' && parsed.customDohUrl.trim()) {
      out['X-Valora-DoH-Url'] = parsed.customDohUrl.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export class AdapterError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = 'AdapterError';
    this.code = code;
    this.status = status;
  }
}

interface ErrorPayload {
  ok?: boolean;
  code?: string;
  message?: string;
}

async function requestJson<T>(
  url: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    token?: string;
    extraHeaders?: Record<string, string>;
    signal?: AbortSignal;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...readStoredDohHeaders(),
    ...options.extraHeaders,
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  let response: Response;
  try {
    response = await fetch(buildApiUrl(url), {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw new AdapterError(
      'NETWORK_ERROR',
      'Tidak dapat terhubung ke server Simply. Periksa koneksi jaringan Anda.',
      0
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new AdapterError(
      'INVALID_RESPONSE',
      'Server mengembalikan respons yang tidak valid.',
      response.status
    );
  }

  const maybeErr = (data || {}) as ErrorPayload;
  if (!response.ok || maybeErr.ok === false) {
    throw new AdapterError(
      maybeErr.code || 'API_ERROR',
      maybeErr.message || 'Permintaan ke adapter provider gagal.',
      response.status
    );
  }

  return data as T;
}

export interface HealthResponse {
  ok: true;
  service: string;
  timestamp: string;
  runtime: RuntimeStatus;
}

export interface ProvidersResponse {
  ok: true;
  runtime: RuntimeStatus;
  providers: ProviderSummary[];
}

export interface PaginationSummary {
  page: number;
  limit: number;
  returned: number;
  totalRaw: number;
  hasNextPage: boolean;
}

export interface CatalogResponse {
  ok: true;
  provider: string;
  filter: string;
  filterLabel?: string;
  page: number;
  limit?: number;
  catalog: CatalogItem[];
  genres: CatalogItem[];
  posts: Post[];
  pagination?: PaginationSummary;
}

export interface SearchResponse {
  ok: true;
  provider: string;
  query: string;
  page: number;
  limit?: number;
  posts: Post[];
  pagination?: PaginationSummary;
}

export interface MetaResponse {
  ok: true;
  provider: string;
  link: string;
  meta: Info;
}

export interface TitleByImdbResponse {
  ok: true;
  imdbId: string;
  provider: string;
  link: string;
  matchedInProvider: boolean;
  meta: Info;
}

export interface EpisodesResponse {
  ok: true;
  provider: string;
  url: string;
  episodes: EpisodeLink[];
}

export interface StreamsResponse {
  ok: true;
  provider: string;
  link: string;
  type: string;
  streams: SafeStream[];
}

export const providerAdapter = {
  getHealth(signal?: AbortSignal): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/api/health', { signal });
  },

  getProviders(options?: { refresh?: boolean; signal?: AbortSignal }): Promise<ProvidersResponse> {
    const query = options?.refresh ? '?refresh=1' : '';
    return requestJson<ProvidersResponse>(`/api/providers${query}`, { signal: options?.signal });
  },

  getCatalog(params: {
    provider: string;
    filter?: string;
    page?: number;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<CatalogResponse> {
    const qs = new URLSearchParams({
      provider: params.provider,
      page: String(params.page ?? 1),
    });
    if (params.filter !== undefined) {
      qs.set('filter', params.filter);
    }
    if (params.limit !== undefined) {
      qs.set('limit', String(params.limit));
    }
    return requestJson<CatalogResponse>(`/api/catalog?${qs.toString()}`, {
      signal: params.signal,
    });
  },

  getTrending(params: {
    provider: string;
    page?: number;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<CatalogResponse> {
    const qs = new URLSearchParams({
      provider: params.provider,
      page: String(params.page ?? 1),
      limit: String(params.limit ?? 14),
    });
    return requestJson<CatalogResponse>(`/api/trending?${qs.toString()}`, {
      signal: params.signal,
    });
  },

  search(params: {
    provider: string;
    query: string;
    page?: number;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<SearchResponse> {
    const qs = new URLSearchParams({
      provider: params.provider,
      q: params.query,
      page: String(params.page ?? 1),
    });
    if (params.limit !== undefined) {
      qs.set('limit', String(params.limit));
    }
    return requestJson<SearchResponse>(`/api/search?${qs.toString()}`, {
      signal: params.signal,
    });
  },

  getMeta(params: {
    provider: string;
    link: string;
    title?: string;
    signal?: AbortSignal;
  }): Promise<MetaResponse> {
    const qs = new URLSearchParams({
      provider: params.provider,
      link: params.link,
    });
    if (params.title) {
      qs.set('title', params.title);
    }
    return requestJson<MetaResponse>(`/api/meta?${qs.toString()}`, { signal: params.signal });
  },

  resolveTitleByImdb(params: {
    imdbId: string;
    provider: string;
    signal?: AbortSignal;
  }): Promise<TitleByImdbResponse> {
    const qs = new URLSearchParams({
      provider: params.provider,
    });
    return requestJson<TitleByImdbResponse>(
      `/api/title/${encodeURIComponent(params.imdbId)}?${qs.toString()}`,
      { signal: params.signal }
    );
  },

  getEpisodes(params: {
    provider: string;
    url: string;
    contentLink?: string;
    signal?: AbortSignal;
  }): Promise<EpisodesResponse> {
    const qs = new URLSearchParams({
      provider: params.provider,
      url: params.url,
    });
    if (params.contentLink) {
      qs.set('contentLink', params.contentLink);
    }
    return requestJson<EpisodesResponse>(`/api/episodes?${qs.toString()}`, {
      signal: params.signal,
    });
  },

  async getStreams(params: {
    provider: string;
    link: string;
    contentLink?: string;
    type: 'movie' | 'series';
    signal?: AbortSignal;
  }): Promise<StreamsResponse> {
    const qs = new URLSearchParams({
      provider: params.provider,
      link: params.link,
      type: params.type,
    });
    if (params.contentLink) {
      qs.set('contentLink', params.contentLink);
    }
    const res = await requestJson<StreamsResponse>(`/api/streams?${qs.toString()}`, {
      signal: params.signal,
    });
    return {
      ...res,
      streams: res.streams.map((stream) => ({
        ...stream,
        link: resolveMediaUrl(stream.link),
        subtitles: stream.subtitles?.map((sub) => ({
          ...sub,
          uri: resolveMediaUrl(sub.uri),
        })),
      })),
    };
  },

  testDoh(options?: {
    provider?: DohProvider;
    customUrl?: string;
    domain?: string;
    signal?: AbortSignal;
  }): Promise<{ ok: true; result: DohTestResult }> {
    const qs = new URLSearchParams();
    if (options?.domain) {
      qs.set('domain', options.domain);
    }
    const extraHeaders: Record<string, string> = {};
    if (options?.provider) {
      extraHeaders['X-Valora-DoH-Provider'] = options.provider;
      if (options.provider === 'custom' && options.customUrl?.trim()) {
        extraHeaders['X-Valora-DoH-Url'] = options.customUrl.trim();
      }
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ ok: true; result: DohTestResult }>(`/api/network/doh-test${suffix}`, {
      extraHeaders,
      signal: options?.signal,
    });
  },
};
