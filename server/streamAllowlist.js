import dns from 'dns';
import net from 'net';

const STREAM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_ALLOWED_ENTRIES = 10_000;

const ALLOWED_PROVIDER_HEADERS = new Set([
  'referer',
  'origin',
  'user-agent',
  'accept',
  'accept-language',
  'cookie',
  'authorization',
]);

// Server-side registry of provider-verified stream URLs & hosts
const allowedStreamUrls = new Map();
const allowedStreamHosts = new Map();
let streamModerationChecker = null;

export function setStreamModerationChecker(checker) {
  streamModerationChecker = typeof checker === 'function' ? checker : null;
}

export function revokeAllowedStreamsByContentId(contentId) {
  if (!contentId) return;
  for (const [url, entry] of allowedStreamUrls.entries()) {
    if (entry.contentId === contentId) {
      allowedStreamUrls.delete(url);
    }
  }
  for (const [host, entry] of allowedStreamHosts.entries()) {
    if (entry.contentId === contentId) {
      allowedStreamHosts.delete(host);
    }
  }
}

export function clearAllowedStreams() {
  allowedStreamUrls.clear();
  allowedStreamHosts.clear();
}

export function sanitizeProviderHeaders(raw) {
  const clean = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    if (!ALLOWED_PROVIDER_HEADERS.has(key.toLowerCase())) continue;
    clean[key] = value.replace(/[\r\n]/g, '').trim();
  }
  return clean;
}

export function isPrivateOrReservedIp(ip) {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
    if (
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb')
    ) {
      return true; // Link-local
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(lower.slice(7));
    }
    return false;
  }

  return true;
}

export function isBlockedHostname(hostname) {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    /^\d+$/.test(lower)
  ) {
    return true;
  }
  if (net.isIP(lower)) {
    return isPrivateOrReservedIp(lower);
  }
  return false;
}

export async function assertPublicHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 2048) {
    throw new Error('INVALID_URL');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('INVALID_URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('INVALID_PROTOCOL');
  }

  if (isBlockedHostname(parsed.hostname)) {
    throw new Error('BLOCKED_HOST');
  }

  const hostWithoutBrackets = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!net.isIP(hostWithoutBrackets)) {
    let records;
    try {
      records = await dns.promises.lookup(hostWithoutBrackets, { all: true });
    } catch {
      throw new Error('DNS_LOOKUP_FAILED');
    }
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error('DNS_LOOKUP_FAILED');
    }
    for (const record of records) {
      if (isPrivateOrReservedIp(record.address)) {
        throw new Error('BLOCKED_HOST');
      }
    }
  }

  return parsed;
}

function getConfiguredAllowedHosts() {
  const raw = process.env.PROXY_ALLOWED_HOSTS || '';
  const hosts = new Set();
  for (const item of raw.split(',')) {
    const trimmed = item.trim().toLowerCase();
    if (trimmed) hosts.add(trimmed);
  }
  return hosts;
}

/**
 * Registers a provider-verified stream URL and its required upstream headers
 * (such as Referer or Origin) for server-side stream proxying.
 * @param {string} url
 * @param {Record<string, string> | undefined} [headers]
 * @param {string | null} [contentId]
 */
export function registerAllowedStreamUrl(url, headers, contentId = null) {
  if (typeof url !== 'string' || !url.trim()) return;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    if (isBlockedHostname(parsed.hostname)) return;

    const now = Date.now();
    const expiresAt = now + STREAM_TTL_MS;
    const cleanHeaders = sanitizeProviderHeaders(headers);

    if (allowedStreamUrls.size >= MAX_ALLOWED_ENTRIES) {
      const oldest = allowedStreamUrls.keys().next().value;
      if (oldest !== undefined) allowedStreamUrls.delete(oldest);
    }
    allowedStreamUrls.set(parsed.href, { headers: cleanHeaders, expiresAt, contentId });

    const hostKey = parsed.hostname.toLowerCase();
    if (allowedStreamHosts.size >= MAX_ALLOWED_ENTRIES) {
      const oldestHost = allowedStreamHosts.keys().next().value;
      if (oldestHost !== undefined) allowedStreamHosts.delete(oldestHost);
    }
    allowedStreamHosts.set(hostKey, { headers: cleanHeaders, expiresAt, contentId });
  } catch {
    // Ignore malformed URLs
  }
}

export function lookupAllowedStream(parsedUrl) {
  const now = Date.now();
  const exact = allowedStreamUrls.get(parsedUrl.href);
  if (exact) {
    if (exact.expiresAt > now) {
      if (exact.contentId && streamModerationChecker && !streamModerationChecker(exact.contentId)) {
        allowedStreamUrls.delete(parsedUrl.href);
        return { allowed: false, blockedByModeration: true, headers: {} };
      }
      return { allowed: true, headers: exact.headers, contentId: exact.contentId };
    }
    allowedStreamUrls.delete(parsedUrl.href);
  }

  const hostKey = parsedUrl.hostname.toLowerCase();
  const hostEntry = allowedStreamHosts.get(hostKey);
  if (hostEntry) {
    if (hostEntry.expiresAt > now) {
      if (
        hostEntry.contentId &&
        streamModerationChecker &&
        !streamModerationChecker(hostEntry.contentId)
      ) {
        allowedStreamHosts.delete(hostKey);
        return { allowed: false, blockedByModeration: true, headers: {} };
      }
      return { allowed: true, headers: hostEntry.headers, contentId: hostEntry.contentId };
    }
    allowedStreamHosts.delete(hostKey);
  }

  const configuredHosts = getConfiguredAllowedHosts();
  if (configuredHosts.has(hostKey)) {
    return { allowed: true, headers: {} };
  }

  return { allowed: false, headers: {} };
}
