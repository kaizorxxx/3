import type {
  ClientCastMessage,
  ServerCastMessage,
} from '../types/cast';
import { buildBackendWsUrl, getApiBaseUrl } from './apiConfig';

export interface NativeCastCapabilities {
  remotePlayback: boolean;
  airPlay: boolean;
}

export interface ExtendedVideoElement extends HTMLVideoElement {
  webkitShowPlaybackTargetPicker?: () => void;
  webkitCurrentPlaybackTargetIsWireless?: boolean;
}

export function detectNativeCastCapabilities(): NativeCastCapabilities {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { remotePlayback: false, airPlay: false };
  }
  const proto = HTMLVideoElement.prototype as unknown as Record<string, unknown>;
  const testEl = document.createElement('video') as ExtendedVideoElement;
  const remotePlayback = Boolean(testEl.remote && typeof testEl.remote.prompt === 'function');
  const airPlay =
    typeof proto.webkitShowPlaybackTargetPicker === 'function' ||
    typeof testEl.webkitShowPlaybackTargetPicker === 'function';

  return { remotePlayback, airPlay };
}

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Layar Browser';
  const ua = navigator.userAgent || '';

  let device = 'Laptop / PC';
  if (/smart-tv|smarttv|googletv|appletv|hbbtv|tizen|web0s|webos|netcast|roku|viera|bravia|aft/i.test(ua)) {
    device = 'Smart TV';
  } else if (/ipad|tablet|playbook|silk/i.test(ua)) {
    device = 'Tablet';
  } else if (/iphone/i.test(ua)) {
    device = 'iPhone';
  } else if (/android/i.test(ua)) {
    device = /mobile/i.test(ua) ? 'Android' : 'Tablet Android';
  } else if (/macintosh/i.test(ua)) {
    device = 'Mac';
  } else if (/windows/i.test(ua)) {
    device = 'Laptop Windows';
  } else if (/linux/i.test(ua)) {
    device = 'PC Linux';
  }

  let browser = 'Browser';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';

  return `${device} · ${browser}`;
}

export function buildCastWsUrl(): string {
  return buildBackendWsUrl('/ws/cast');
}

export function buildReceiverUrl(code: string): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('cast', code);
  return url.toString();
}

export function toAbsoluteMediaUrl(relativeOrAbsolute: string): string {
  try {
    const base = getApiBaseUrl() || window.location.origin;
    return new URL(relativeOrAbsolute, base).toString();
  } catch {
    return relativeOrAbsolute;
  }
}

export type CastConnectionState = 'disconnected' | 'connecting' | 'connected';

export interface CastSocketHandlers {
  onMessage: (msg: ServerCastMessage) => void;
  onConnectionChange?: (state: CastConnectionState) => void;
  onOpen?: () => void;
}

export class CastSocketClient {
  private ws: WebSocket | null = null;
  private handlers: CastSocketHandlers;
  private closedByUser = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private outboundQueue: ClientCastMessage[] = [];

  constructor(handlers: CastSocketHandlers) {
    this.handlers = handlers;
  }

  public connect(): void {
    this.closedByUser = false;
    this.openSocket();
  }

  public send(msg: ClientCastMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    if (this.outboundQueue.length < 20) {
      this.outboundQueue.push(msg);
    }
  }

  public close(): void {
    this.closedByUser = true;
    this.outboundQueue = [];
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'leave' }));
        }
        this.ws.close();
      } catch {
        // Ignore socket teardown error
      }
      this.ws = null;
    }
    this.handlers.onConnectionChange?.('disconnected');
  }

  private openSocket(): void {
    if (this.closedByUser) return;
    this.handlers.onConnectionChange?.('connecting');

    const socket = new WebSocket(buildCastWsUrl());
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectAttempts = 0;
      this.handlers.onConnectionChange?.('connected');
      this.handlers.onOpen?.();

      while (this.outboundQueue.length > 0 && socket.readyState === WebSocket.OPEN) {
        const next = this.outboundQueue.shift();
        if (next) {
          socket.send(JSON.stringify(next));
        }
      }

      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
      }
      this.pingTimer = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25000);
    };

    socket.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as ServerCastMessage;
        this.handlers.onMessage(parsed);
      } catch {
        // Ignore malformed server payload
      }
    };

    socket.onclose = () => {
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (this.ws === socket) {
        this.ws = null;
      }
      this.handlers.onConnectionChange?.('disconnected');

      if (!this.closedByUser) {
        const delay = Math.min(10000, 1000 * Math.pow(1.6, this.reconnectAttempts));
        this.reconnectAttempts += 1;
        this.reconnectTimer = window.setTimeout(() => {
          this.openSocket();
        }, delay);
      }
    };

    socket.onerror = () => {
      // onclose handles reconnect cleanly
    };
  }
}
