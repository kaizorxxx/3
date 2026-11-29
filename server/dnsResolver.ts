import { AsyncLocalStorage } from 'async_hooks';
import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';
import axios, { type AxiosStatic } from 'axios';
import { isSafeExternalUrl } from './security.ts';

export type DohProviderId = 'off' | 'cloudflare' | 'google' | 'adguard' | 'custom';

export interface DohConfig {
  provider: DohProviderId;
  customUrl?: string;
}

export interface DohTestResult {
  ok: boolean;
  provider: DohProviderId;
  endpoint: string | null;
  domain: string;
  addresses: string[];
  latencyMs: number;
  fallbackUsed: boolean;
  message: string;
}

export const DOH_PRESET_ENDPOINTS: Record<Exclude<DohProviderId, 'off' | 'custom'>, string> = {
  cloudflare: 'https://cloudflare-dns.com/dns-query',
  google: 'https://dns.google/resolve',
  adguard: 'https://dns.adguard-dns.com/resolve',
};

const VALID_PROVIDERS = new Set<DohProviderId>([
  'off',
  'cloudflare',
  'google',
  'adguard',
  'custom',
]);

const dohStorage = new AsyncLocalStorage<DohConfig>();

interface CachedDnsEntry {
  addresses: Array<{ address: string; family: 4 | 6 }>;
  expiresAt: number;
}

const dnsCache = new Map<string, CachedDnsEntry>();
const MAX_DNS_CACHE_ENTRIES = 500;
const DOH_QUERY_TIMEOUT_MS = 4500;

export function sanitizeCustomDohUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    if (!isSafeExternalUrl(parsed.href)) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function resolveDohEndpoint(config: DohConfig): string | null {
  if (config.provider === 'off') return null;
  if (config.provider === 'custom') {
    return sanitizeCustomDohUrl(config.customUrl) ?? null;
  }
  return DOH_PRESET_ENDPOINTS[config.provider] ?? null;
}

export function parseDohConfigFromHeaders(
  headers: Record<string, string | string[] | undefined>
): DohConfig {
  const rawProvider = headers['x-valora-doh-provider'];
  const providerStr = (Array.isArray(rawProvider) ? rawProvider[0] : rawProvider || '')
    .trim()
    .toLowerCase() as DohProviderId;

  if (!VALID_PROVIDERS.has(providerStr)) {
    return { provider: 'off' };
  }

  if (providerStr === 'custom') {
    const rawUrl = headers['x-valora-doh-url'];
    const urlStr = Array.isArray(rawUrl) ? rawUrl[0] : rawUrl;
    const safeUrl = sanitizeCustomDohUrl(urlStr);
    if (!safeUrl) {
      return { provider: 'off' };
    }
    return { provider: 'custom', customUrl: safeUrl };
  }

  return { provider: providerStr };
}

export function runWithDohConfig<T>(config: DohConfig, fn: () => T): T {
  return dohStorage.run(config, fn);
}

export function getCurrentDohConfig(): DohConfig {
  return dohStorage.getStore() ?? { provider: 'off' };
}

interface DohJsonAnswer {
  type?: number;
  TTL?: number;
  data?: string;
}

interface DohJsonResponse {
  Status?: number;
  Answer?: DohJsonAnswer[];
}

async function queryDohJson(
  endpoint: string,
  hostname: string,
  recordType: 'A' | 'AAAA'
): Promise<{ addresses: Array<{ address: string; family: 4 | 6 }>; ttlSec: number }> {
  const queryUrl = new URL(endpoint);
  queryUrl.searchParams.set('name', hostname);
  queryUrl.searchParams.set('type', recordType);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOH_QUERY_TIMEOUT_MS);

  try {
    const res = await fetch(queryUrl.href, {
      method: 'GET',
      headers: {
        Accept: 'application/dns-json',
        'User-Agent': 'Simply-DoH-Resolver/1.0',
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`DoH HTTP ${res.status}`);
    }

    const payload = (await res.json()) as DohJsonResponse;
    if (!Array.isArray(payload.Answer)) {
      return { addresses: [], ttlSec: 60 };
    }

    const targetType = recordType === 'A' ? 1 : 28;
    const expectedFamily: 4 | 6 = recordType === 'A' ? 4 : 6;
    const addresses: Array<{ address: string; family: 4 | 6 }> = [];
    let minTtl = 180;

    for (const answer of payload.Answer) {
      if (answer.type !== targetType || typeof answer.data !== 'string') continue;
      const ip = answer.data.trim();
      const ipFamily = net.isIP(ip);
      if (ipFamily === expectedFamily) {
        addresses.push({ address: ip, family: expectedFamily });
        if (typeof answer.TTL === 'number' && Number.isFinite(answer.TTL)) {
          minTtl = Math.min(minTtl, answer.TTL);
        }
      }
    }

    return {
      addresses,
      ttlSec: Math.max(30, Math.min(300, Math.floor(minTtl))),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveHostViaDoh(
  hostname: string,
  config: DohConfig
): Promise<Array<{ address: string; family: 4 | 6 }>> {
  const endpoint = resolveDohEndpoint(config);
  if (!endpoint) return [];

  // Prevent recursive DoH lookup for the DoH server's own hostname
  try {
    const endpointHost = new URL(endpoint).hostname.toLowerCase();
    if (hostname.toLowerCase() === endpointHost) {
      return [];
    }
  } catch {
    return [];
  }

  const cacheKey = `${endpoint}|${hostname.toLowerCase()}`;
  const now = Date.now();
  const cached = dnsCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.addresses;
  }

  const ipv4Result = await queryDohJson(endpoint, hostname, 'A');
  let addresses = ipv4Result.addresses;
  let ttlSec = ipv4Result.ttlSec;

  if (addresses.length === 0) {
    const ipv6Result = await queryDohJson(endpoint, hostname, 'AAAA');
    addresses = ipv6Result.addresses;
    ttlSec = ipv6Result.ttlSec;
  }

  if (addresses.length > 0) {
    if (dnsCache.size >= MAX_DNS_CACHE_ENTRIES) {
      const oldestKey = dnsCache.keys().next().value;
      if (oldestKey !== undefined) {
        dnsCache.delete(oldestKey);
      }
    }
    dnsCache.set(cacheKey, {
      addresses,
      expiresAt: now + ttlSec * 1000,
    });
  }

  return addresses;
}

type NodeLookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number
) => void;

export function createDohLookup(): (
  hostname: string,
  options: dns.LookupOptions,
  callback: NodeLookupCallback
) => void {
  return (hostname, options, callback) => {
    const opts = typeof options === 'object' && options !== null ? options : {};
    const config = getCurrentDohConfig();

    if (
      config.provider === 'off' ||
      !hostname ||
      net.isIP(hostname) !== 0 ||
      hostname === 'localhost'
    ) {
      dns.lookup(hostname, opts, callback as never);
      return;
    }

    const endpoint = resolveDohEndpoint(config);
    if (!endpoint) {
      dns.lookup(hostname, opts, callback as never);
      return;
    }

    resolveHostViaDoh(hostname, config)
      .then((records) => {
        if (records.length === 0) {
          dns.lookup(hostname, opts, callback as never);
          return;
        }
        if (opts.all) {
          callback(null, records);
        } else {
          const requestedFamily = opts.family === 4 || opts.family === 6 ? opts.family : undefined;
          const match = requestedFamily
            ? records.find((r) => r.family === requestedFamily) || records[0]
            : records[0];
          callback(null, match.address, match.family);
        }
      })
      .catch(() => {
        // Graceful fallback to system DNS if DoH endpoint is unreachable
        dns.lookup(hostname, opts, callback as never);
      });
  };
}

let sharedDohAxios: AxiosStatic | null = null;

/**
 * Returns an axios instance backed by custom HTTP/HTTPS agents whose DNS lookup
 * dynamically honors the active per-request DNS-over-HTTPS (DoH) configuration,
 * while preserving static axios helpers expected by provider modules.
 */
export function getDohAwareAxios(): AxiosStatic {
  if (sharedDohAxios) {
    return sharedDohAxios;
  }

  const lookup = createDohLookup();
  const httpAgent = new http.Agent({
    keepAlive: true,
    maxSockets: 32,
    lookup: lookup as unknown as http.AgentOptions['lookup'],
  });
  const httpsAgent = new https.Agent({
    keepAlive: true,
    maxSockets: 32,
    lookup: lookup as unknown as https.AgentOptions['lookup'],
  });

  const instance = axios.create({
    httpAgent,
    httpsAgent,
  });

  sharedDohAxios = Object.assign(instance, {
    Axios: axios.Axios,
    AxiosError: axios.AxiosError,
    AxiosHeaders: axios.AxiosHeaders,
    Cancel: axios.Cancel,
    CanceledError: axios.CanceledError,
    CancelToken: axios.CancelToken,
    HttpStatusCode: axios.HttpStatusCode,
    VERSION: axios.VERSION,
    isCancel: axios.isCancel,
    isAxiosError: axios.isAxiosError,
    all: axios.all,
    spread: axios.spread,
    toFormData: axios.toFormData,
    formToJSON: axios.formToJSON,
    mergeConfig: axios.mergeConfig,
    getAdapter: axios.getAdapter,
    create: (config?: Parameters<typeof axios.create>[0]) =>
      axios.create({ httpAgent, httpsAgent, ...config }),
  }) as unknown as AxiosStatic;

  return sharedDohAxios;
}

const SAFE_TEST_DOMAIN_REGEX = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export async function testDohResolution(
  config: DohConfig,
  rawDomain = 'cloudflare.com'
): Promise<DohTestResult> {
  const domain = SAFE_TEST_DOMAIN_REGEX.test(rawDomain.trim())
    ? rawDomain.trim().toLowerCase()
    : 'cloudflare.com';
  const start = Date.now();

  if (config.provider === 'off') {
    try {
      const resolved = await dns.promises.lookup(domain, { all: true });
      const latencyMs = Date.now() - start;
      return {
        ok: true,
        provider: 'off',
        endpoint: null,
        domain,
        addresses: resolved.map((r) => r.address).slice(0, 4),
        latencyMs,
        fallbackUsed: false,
        message: `DNS sistem aktif — ${domain} terselesaikan dalam ${latencyMs} ms.`,
      };
    } catch (err) {
      return {
        ok: false,
        provider: 'off',
        endpoint: null,
        domain,
        addresses: [],
        latencyMs: Date.now() - start,
        fallbackUsed: false,
        message: err instanceof Error ? err.message : 'Gagal melakukan lookup DNS sistem.',
      };
    }
  }

  const endpoint = resolveDohEndpoint(config);
  if (!endpoint) {
    return {
      ok: false,
      provider: config.provider,
      endpoint: null,
      domain,
      addresses: [],
      latencyMs: Date.now() - start,
      fallbackUsed: false,
      message: 'URL Custom DoH tidak valid. Gunakan URL HTTPS publik yang valid.',
    };
  }

  try {
    // Bypass cache for live diagnostics by calling queryDohJson directly
    const ipv4 = await queryDohJson(endpoint, domain, 'A');
    const records =
      ipv4.addresses.length > 0
        ? ipv4.addresses
        : (await queryDohJson(endpoint, domain, 'AAAA')).addresses;
    const latencyMs = Date.now() - start;

    if (records.length === 0) {
      return {
        ok: false,
        provider: config.provider,
        endpoint,
        domain,
        addresses: [],
        latencyMs,
        fallbackUsed: false,
        message: `Endpoint DoH merespons (${latencyMs} ms), tetapi tidak mengembalikan alamat IP untuk ${domain}.`,
      };
    }

    return {
      ok: true,
      provider: config.provider,
      endpoint,
      domain,
      addresses: records.map((r) => r.address).slice(0, 4),
      latencyMs,
      fallbackUsed: false,
      message: `DoH aktif (${config.provider}) — ${domain} → ${records[0].address} (${latencyMs} ms).`,
    };
  } catch (err) {
    return {
      ok: false,
      provider: config.provider,
      endpoint,
      domain,
      addresses: [],
      latencyMs: Date.now() - start,
      fallbackUsed: true,
      message: `Gagal menghubungi endpoint DoH (${err instanceof Error ? err.message : 'timeout'}). Permintaan akan otomatis fallback ke DNS sistem.`,
    };
  }
}
