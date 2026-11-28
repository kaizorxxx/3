import Hls from 'hls.js';
import type { SafeStream } from '../types/valora';

export interface BrowserPlaybackCapabilities {
  hlsViaHlsJs: boolean;
  hlsNative: boolean;
  mp4H264: boolean;
  webmVp9: boolean;
  mkvContainer: boolean;
  pictureInPicture: boolean;
  fullscreen: boolean;
}

export interface StreamCompatibility {
  supported: boolean;
  mode: 'hls-js' | 'native-hls' | 'native-html5' | 'unsupported';
  formatLabel: string;
  reason?: string;
}

export function detectBrowserPlaybackCapabilities(): BrowserPlaybackCapabilities {
  if (typeof document === 'undefined') {
    return {
      hlsViaHlsJs: false,
      hlsNative: false,
      mp4H264: false,
      webmVp9: false,
      mkvContainer: false,
      pictureInPicture: false,
      fullscreen: false,
    };
  }

  const video = document.createElement('video');

  return {
    hlsViaHlsJs: Hls.isSupported(),
    hlsNative: Boolean(video.canPlayType('application/vnd.apple.mpegurl')),
    mp4H264: Boolean(video.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')),
    webmVp9: Boolean(video.canPlayType('video/webm; codecs="vp9, opus"')),
    mkvContainer: Boolean(video.canPlayType('video/x-matroska')),
    pictureInPicture: Boolean(document.pictureInPictureEnabled),
    fullscreen: Boolean(document.fullscreenEnabled),
  };
}

export function classifyStreamCompatibility(
  stream: SafeStream,
  caps: BrowserPlaybackCapabilities = detectBrowserPlaybackCapabilities()
): StreamCompatibility {
  const lowerType = (stream.type || '').toLowerCase();
  const lowerUrl = (stream.link || '').toLowerCase();

  if (lowerType.includes('dash') || lowerUrl.includes('.mpd')) {
    return {
      supported: false,
      mode: 'unsupported',
      formatLabel: 'MPEG-DASH (.mpd)',
      reason:
        'Stream MPEG-DASH belum didukung langsung oleh pemutar HTML5 standar di browser ini tanpa engine DASH terpisah.',
    };
  }

  if (lowerType.includes('torrent') || lowerUrl.startsWith('magnet:')) {
    return {
      supported: false,
      mode: 'unsupported',
      formatLabel: 'Torrent / Magnet',
      reason:
        'Stream berbasis torrent/magnet tidak dapat diputar langsung di browser standar.',
    };
  }

  const isHls =
    lowerType.includes('m3u8') ||
    lowerType.includes('hls') ||
    lowerUrl.includes('.m3u8');

  if (isHls) {
    if (caps.hlsViaHlsJs) {
      return { supported: true, mode: 'hls-js', formatLabel: 'HLS (m3u8)' };
    }
    if (caps.hlsNative) {
      return { supported: true, mode: 'native-hls', formatLabel: 'HLS Native' };
    }
    return {
      supported: false,
      mode: 'unsupported',
      formatLabel: 'HLS (m3u8)',
      reason: 'Browser ini tidak mendukung pemutaran HLS (MediaSource Extensions maupun native HLS).',
    };
  }

  if (lowerType.includes('mkv') || lowerUrl.includes('.mkv')) {
    return {
      supported: true,
      mode: 'native-html5',
      formatLabel: 'MKV / Direct',
    };
  }

  if (lowerType.includes('webm') || lowerUrl.includes('.webm')) {
    if (caps.webmVp9) {
      return { supported: true, mode: 'native-html5', formatLabel: 'WebM' };
    }
    return {
      supported: false,
      mode: 'unsupported',
      formatLabel: 'WebM',
      reason: 'Browser ini tidak mendukung codec WebM.',
    };
  }

  if (
    lowerType.includes('mp4') ||
    lowerUrl.includes('.mp4') ||
    lowerType === 'video' ||
    lowerType === 'direct'
  ) {
    return {
      supported: caps.mp4H264,
      mode: caps.mp4H264 ? 'native-html5' : 'unsupported',
      formatLabel: 'MP4',
      reason: caps.mp4H264 ? undefined : 'Browser ini tidak mendukung pemutaran MP4 (H.264).',
    };
  }

  // Allow same-origin server-proxied streams (/api/proxy/stream/... or /api/media/...) or safe http(s) URLs
  if (
    lowerUrl.startsWith('/api/proxy/stream/') ||
    lowerUrl.startsWith('/api/media/') ||
    /^https?:\/\//i.test(stream.link)
  ) {
    return {
      supported: true,
      mode: 'native-html5',
      formatLabel: stream.type || 'Direct Stream',
    };
  }

  return {
    supported: false,
    mode: 'unsupported',
    formatLabel: stream.type || 'Tidak dikenal',
    reason: 'Format stream tidak kompatibel dengan pemutar web.',
  };
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function isStreamDownloadable(stream: SafeStream): boolean {
  const lowerType = (stream.type || '').toLowerCase();
  const lowerUrl = (stream.link || '').toLowerCase();

  if (
    lowerType.includes('m3u8') ||
    lowerType.includes('hls') ||
    lowerUrl.includes('.m3u8') ||
    lowerType.includes('dash') ||
    lowerUrl.includes('.mpd') ||
    lowerType.includes('torrent') ||
    lowerUrl.startsWith('magnet:')
  ) {
    return false;
  }

  return (
    lowerUrl.startsWith('/api/media/') ||
    lowerUrl.startsWith('/api/proxy/stream/') ||
    /^https?:\/\//i.test(stream.link)
  );
}

export function buildStreamDownloadUrl(stream: SafeStream, title: string, episodeTitle?: string): string {
  const rawName = [title, episodeTitle, stream.quality].filter(Boolean).join(' - ');
  const safeBase =
    rawName
      .replace(/[^a-zA-Z0-9._ -]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || 'video';

  const lowerType = (stream.type || '').toLowerCase();
  const lowerUrl = (stream.link || '').toLowerCase();
  let ext = 'mp4';
  if (lowerType.includes('mkv') || lowerUrl.includes('.mkv')) {
    ext = 'mkv';
  } else if (lowerType.includes('webm') || lowerUrl.includes('.webm')) {
    ext = 'webm';
  }

  const filename = `${safeBase}.${ext}`;
  const sep = stream.link.includes('?') ? '&' : '?';
  if (stream.link.startsWith('/api/media/') || stream.link.includes('/api/media/')) {
    return `${stream.link}${sep}download=1&filename=${encodeURIComponent(filename)}`;
  }
  return stream.link;
}
