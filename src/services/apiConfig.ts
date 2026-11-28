/**
 * Centralized API & WebSocket base URL resolution.
 *
 * - Default (single-server / local dev): `VITE_API_BASE_URL` is empty, so all
 *   requests stay same-origin (`/api/...` and `ws(s)://<current-host>/ws/cast`).
 * - Split deployment (e.g., Frontend on Vercel + Node.js backend on Railway/Render/VPS):
 *   set `VITE_API_BASE_URL=https://your-backend.example.com` in Vercel Environment Variables
 *   and add your Vercel origin to `CORS_ALLOWED_ORIGINS` on the backend.
 */

function normalizeBaseUrl(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

const API_BASE_URL = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL);

export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

export function buildApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;
}

export function resolveMediaUrl(url: string): string {
  if (!url) return url;
  if (url.startsWith('/api/')) {
    return buildApiUrl(url);
  }
  return url;
}

export function toRelativeApiPath(url: string): string {
  if (!url) return url;
  if (url.startsWith('/api/')) return url;
  if (API_BASE_URL && url.startsWith(`${API_BASE_URL}/api/`)) {
    return url.slice(API_BASE_URL.length);
  }
  return url;
}

export function isBackendMediaUrl(url: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (lower.startsWith('/api/proxy/stream/') || lower.startsWith('/api/media/')) {
    return true;
  }
  if (API_BASE_URL) {
    const lowerBase = API_BASE_URL.toLowerCase();
    return (
      lower.startsWith(`${lowerBase}/api/proxy/stream/`) ||
      lower.startsWith(`${lowerBase}/api/media/`)
    );
  }
  return false;
}

export function buildBackendWsUrl(wsPath: string): string {
  const normalizedPath = wsPath.startsWith('/') ? wsPath : `/${wsPath}`;
  if (API_BASE_URL) {
    const parsed = new URL(API_BASE_URL);
    const protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const basePath = parsed.pathname.replace(/\/+$/, '');
    return `${protocol}//${parsed.host}${basePath}${normalizedPath}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${normalizedPath}`;
}
