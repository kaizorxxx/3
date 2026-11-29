import type {
  AdminAuditEntry,
  AdminModerationRecord,
  CatalogItem,
  ContentFlag,
  DohProvider,
  DohTestResult,
  EpisodeLink,
  Info,
  ModerationStatus,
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
  totalApproved: number;
  totalRaw: number;
  hasNextPage: boolean;
}

export interface ModerationSummary {
  approvedCount: number;
  pendingCount: number;
  restrictedCount?: number;
  blockedCount: number;
  needsRecheckCount?: number;
  errorCount: number;
  enqueuedCount: number;
  blockedQuery?: boolean;
  filterDurationMs: number;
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
  moderation?: ModerationSummary;
}

export interface SearchResponse {
  ok: true;
  provider: string;
  query: string;
  page: number;
  limit?: number;
  posts: Post[];
  pagination?: PaginationSummary;
  moderation?: ModerationSummary;
}

export interface MetaResponse {
  ok: true;
  provider: string;
  link: string;
  contentId?: string;
  meta: Info;
}

export interface EpisodesResponse {
  ok: true;
  provider: string;
  url: string;
  contentId?: string;
  episodes: EpisodeLink[];
}

export interface StreamsResponse {
  ok: true;
  provider: string;
  link: string;
  type: string;
  contentId?: string;
  streams: SafeStream[];
}

export interface ModerationBatchValidateResponse {
  ok: true;
  results: Record<string, { allowed: boolean; status: ModerationStatus }>;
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
    signal?: AbortSignal;
  }): Promise<MetaResponse> {
    const qs = new URLSearchParams({
      provider: params.provider,
      link: params.link,
    });
    return requestJson<MetaResponse>(`/api/meta?${qs.toString()}`, { signal: params.signal });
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

  validateModerationBatch(
    items: Array<{ provider: string; link: string }>,
    signal?: AbortSignal
  ): Promise<ModerationBatchValidateResponse> {
    return requestJson<ModerationBatchValidateResponse>('/api/moderation/validate-batch', {
      method: 'POST',
      body: { items },
      signal,
    });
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

export interface AdminAuthStatusResponse {
  ok: true;
  configuredViaEnv: boolean;
  setupRequired: boolean;
}

export interface AdminAuthTokenResponse {
  ok: true;
  token: string;
  expiresAt: number;
  message?: string;
}

export interface AdminRecordsListResponse {
  ok: true;
  items: AdminModerationRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminRecordDetailResponse {
  ok: true;
  record: AdminModerationRecord;
  history: AdminAuditEntry[];
}

export interface AdminMetricsResponse {
  ok: true;
  metrics: {
    policyVersion: string;
    audiencePolicy: string;
    cache: {
      hits: number;
      misses: number;
      hitRatio: number;
      size: number;
    };
    database: {
      totalRecords: number;
      approvedRecords: number;
      pendingReviewRecords: number;
      restrictedRecords: number;
      blockedRecords: number;
      needsRecheckRecords: number;
      auditLogCount: number;
    };
    worker: {
      queueDepth: number;
      isProcessing: boolean;
      totalScanned: number;
    };
  };
}

export const adminModerationApi = {
  getAuthStatus(signal?: AbortSignal): Promise<AdminAuthStatusResponse> {
    return requestJson<AdminAuthStatusResponse>('/api/admin/auth/status', { signal });
  },

  setupPassword(password: string): Promise<AdminAuthTokenResponse> {
    return requestJson<AdminAuthTokenResponse>('/api/admin/auth/setup', {
      method: 'POST',
      body: { password },
    });
  },

  login(password: string): Promise<AdminAuthTokenResponse> {
    return requestJson<AdminAuthTokenResponse>('/api/admin/auth/login', {
      method: 'POST',
      body: { password },
    });
  },

  logout(token: string): Promise<{ ok: true }> {
    return requestJson<{ ok: true }>('/api/admin/auth/logout', {
      method: 'POST',
      token,
    });
  },

  getMetrics(token: string, signal?: AbortSignal): Promise<AdminMetricsResponse> {
    return requestJson<AdminMetricsResponse>('/api/admin/moderation/metrics', {
      token,
      signal,
    });
  },

  listRecords(
    token: string,
    params: {
      status?: ModerationStatus | 'all';
      provider?: string;
      q?: string;
      page?: number;
      limit?: number;
    },
    signal?: AbortSignal
  ): Promise<AdminRecordsListResponse> {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.provider) qs.set('provider', params.provider);
    if (params.q) qs.set('q', params.q);
    qs.set('page', String(params.page ?? 1));
    qs.set('limit', String(params.limit ?? 25));
    return requestJson<AdminRecordsListResponse>(`/api/admin/moderation/records?${qs.toString()}`, {
      token,
      signal,
    });
  },

  getRecordDetail(
    token: string,
    contentId: string,
    signal?: AbortSignal
  ): Promise<AdminRecordDetailResponse> {
    return requestJson<AdminRecordDetailResponse>(
      `/api/admin/moderation/records/${encodeURIComponent(contentId)}`,
      { token, signal }
    );
  },

  approve(
    token: string,
    contentId: string,
    note?: string
  ): Promise<{ ok: true; message: string; record?: AdminModerationRecord }> {
    return requestJson(`/api/admin/moderation/records/${encodeURIComponent(contentId)}/approve`, {
      method: 'POST',
      token,
      body: { note },
    });
  },

  block(
    token: string,
    contentId: string,
    reason?: string,
    flags?: ContentFlag[]
  ): Promise<{ ok: true; message: string; record?: AdminModerationRecord }> {
    return requestJson(`/api/admin/moderation/records/${encodeURIComponent(contentId)}/block`, {
      method: 'POST',
      token,
      body: { reason, flags },
    });
  },

  recheck(
    token: string,
    contentId: string,
    reason?: string
  ): Promise<{ ok: true; message: string; record?: AdminModerationRecord }> {
    return requestJson(`/api/admin/moderation/records/${encodeURIComponent(contentId)}/recheck`, {
      method: 'POST',
      token,
      body: { reason },
    });
  },

  emergencyBlock(
    token: string,
    payload: {
      contentId?: string;
      providerId?: string;
      link?: string;
      reason?: string;
      flags?: ContentFlag[];
    }
  ): Promise<{ ok: true; contentId: string; message: string; record?: AdminModerationRecord }> {
    return requestJson('/api/admin/moderation/emergency-block', {
      method: 'POST',
      token,
      body: payload,
    });
  },

  cleanupCache(token: string): Promise<{
    ok: true;
    recheckMarked: number;
    queuedForScan: number;
    message: string;
  }> {
    return requestJson('/api/admin/moderation/cleanup-cache', {
      method: 'POST',
      token,
    });
  },
};
