import crypto from 'crypto';
import type { Server as HttpServer } from 'http';
import { Router, type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  INITIAL_CAST_PLAYBACK,
  normalizeCastCode,
  type CastMediaPayload,
  type CastPlaybackState,
  type CastRemoteCommand,
  type CastRoomSnapshot,
  type ServerCastMessage,
} from '../src/types/cast.ts';

// Easy-to-read alphabet without ambiguous 0/O/1/I characters
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_ACTIVE_ROOMS = 500;

interface CastRoom {
  code: string;
  receiver: WebSocket | null;
  receiverName: string;
  senders: Set<WebSocket>;
  media: CastMediaPayload | null;
  playback: CastPlaybackState;
  updatedAt: number;
}

interface SocketMeta {
  role: 'receiver' | 'sender' | null;
  roomCode: string | null;
}

/**
 * Only allow moderated same-origin media relay URLs (/api/media/...) to be cast.
 * This prevents open-relay abuse and guarantees all cast playback obeys strict
 * fail-closed backend content moderation and token revocation.
 */
function isValidModeratedMediaPath(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (trimmed.startsWith('/api/media/') || trimmed.startsWith('/api/proxy/stream/')) {
    return !trimmed.includes('..') && !trimmed.includes('\r') && !trimmed.includes('\n');
  }
  return false;
}

const subtitleSchema = z.object({
  title: z.string().trim().min(1).max(120),
  language: z.string().trim().max(40).optional(),
  uri: z.string().trim().refine(isValidModeratedMediaPath, {
    message: 'URL subtitle harus berasal dari jalur media termoderasi.',
  }),
  type: z.string().trim().max(40).optional(),
});

const mediaPayloadSchema = z.object({
  title: z.string().trim().min(1).max(240),
  episodeTitle: z.string().trim().max(240).optional(),
  image: z.string().trim().max(2048).optional(),
  streamUrl: z.string().trim().refine(isValidModeratedMediaPath, {
    message: 'Stream yang ditransmisikan harus melalui jalur media termoderasi.',
  }),
  streamType: z.string().trim().min(1).max(80),
  server: z.string().trim().min(1).max(120),
  quality: z.string().trim().max(60).optional(),
  subtitles: z.array(subtitleSchema).max(30).optional(),
  subtitleIndex: z.number().int().min(-1).max(30).optional(),
  startTime: z.number().min(0).max(86400).optional(),
});

const playbackPatchSchema = z.object({
  status: z.enum(['idle', 'loading', 'playing', 'paused', 'ended', 'error']).optional(),
  currentTime: z.number().min(0).max(86400).optional(),
  duration: z.number().min(0).max(86400).optional(),
  volume: z.number().min(0).max(1).optional(),
  muted: z.boolean().optional(),
  playbackRate: z.number().min(0.25).max(4).optional(),
  subtitleIndex: z.number().int().min(-1).max(30).optional(),
  errorMessage: z.string().trim().max(300).optional(),
});

const commandSchema: z.ZodType<CastRemoteCommand> = z.discriminatedUnion('action', [
  z.object({ action: z.literal('play') }),
  z.object({ action: z.literal('pause') }),
  z.object({ action: z.literal('seek'), time: z.number().min(0).max(86400) }),
  z.object({ action: z.literal('setVolume'), volume: z.number().min(0).max(1) }),
  z.object({ action: z.literal('setMuted'), muted: z.boolean() }),
  z.object({ action: z.literal('setRate'), rate: z.number().min(0.25).max(4) }),
  z.object({ action: z.literal('setSubtitle'), index: z.number().int().min(-1).max(30) }),
  z.object({ action: z.literal('stop') }),
]);

const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('receiver:register'),
    code: z.string().trim().max(12).optional(),
    deviceName: z.string().trim().max(64).optional(),
  }),
  z.object({
    type: z.literal('receiver:rename'),
    deviceName: z.string().trim().min(1).max(64),
  }),
  z.object({
    type: z.literal('receiver:state'),
    state: playbackPatchSchema,
  }),
  z.object({
    type: z.literal('sender:create'),
    media: mediaPayloadSchema,
  }),
  z.object({
    type: z.literal('sender:join'),
    code: z.string().trim().min(4).max(12),
    media: mediaPayloadSchema.optional(),
  }),
  z.object({
    type: z.literal('sender:load'),
    media: mediaPayloadSchema,
  }),
  z.object({
    type: z.literal('sender:command'),
    command: commandSchema,
  }),
  z.object({
    type: z.literal('leave'),
  }),
  z.object({
    type: z.literal('ping'),
  }),
]);

export class CastHub {
  private readonly rooms = new Map<string, CastRoom>();
  private readonly socketMeta = new WeakMap<WebSocket, SocketMeta>();
  private cleanupInterval: ReturnType<typeof setInterval> | null = null;

  private generateUniqueCode(): string {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const bytes = crypto.randomBytes(6);
      let code = '';
      for (let i = 0; i < 6; i += 1) {
        code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
  }

  private evictExpiredRooms(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      const hasConnections = Boolean(room.receiver) || room.senders.size > 0;
      if (!hasConnections && now - room.updatedAt > ROOM_IDLE_TTL_MS) {
        this.rooms.delete(code);
      }
    }

    if (this.rooms.size > MAX_ACTIVE_ROOMS) {
      const sorted = Array.from(this.rooms.values()).sort(
        (a, b) => a.updatedAt - b.updatedAt
      );
      for (const room of sorted) {
        if (this.rooms.size <= MAX_ACTIVE_ROOMS) break;
        if (!room.receiver && room.senders.size === 0) {
          this.rooms.delete(room.code);
        }
      }
    }
  }

  private toSnapshot(room: CastRoom): CastRoomSnapshot {
    return {
      code: room.code,
      receiverConnected: Boolean(room.receiver && room.receiver.readyState === WebSocket.OPEN),
      receiverName: room.receiverName,
      senderCount: room.senders.size,
      media: room.media,
      playback: { ...room.playback },
      updatedAt: room.updatedAt,
    };
  }

  private sendJson(ws: WebSocket | null, payload: ServerCastMessage): void {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore closed socket send errors
    }
  }

  private broadcastRoomState(room: CastRoom): void {
    const snapshot = this.toSnapshot(room);
    const msg: ServerCastMessage = { type: 'room:state', room: snapshot };
    this.sendJson(room.receiver, msg);
    for (const sender of room.senders) {
      this.sendJson(sender, msg);
    }
  }

  private detachSocket(ws: WebSocket): void {
    const meta = this.socketMeta.get(ws);
    if (!meta || !meta.roomCode) return;

    const room = this.rooms.get(meta.roomCode);
    meta.roomCode = null;
    const prevRole = meta.role;
    meta.role = null;

    if (!room) return;

    if (prevRole === 'receiver' && room.receiver === ws) {
      room.receiver = null;
      room.playback = { ...room.playback, status: room.media ? 'paused' : 'idle' };
      room.updatedAt = Date.now();
      this.broadcastRoomState(room);
    } else if (prevRole === 'sender') {
      room.senders.delete(ws);
      room.updatedAt = Date.now();
      this.broadcastRoomState(room);
    }
  }

  public getRoomSnapshot(codeInput: string): CastRoomSnapshot | null {
    const code = normalizeCastCode(codeInput);
    if (code.length < 4) return null;
    const room = this.rooms.get(code);
    if (!room) return null;
    return this.toSnapshot(room);
  }

  public attach(httpServer: HttpServer): WebSocketServer {
    const wss = new WebSocketServer({
      server: httpServer,
      path: '/ws/cast',
      maxPayload: 64 * 1024,
    });

    if (!this.cleanupInterval) {
      this.cleanupInterval = setInterval(() => this.evictExpiredRooms(), 10 * 60 * 1000);
      this.cleanupInterval.unref?.();
    }

    wss.on('connection', (ws) => {
      this.socketMeta.set(ws, { role: null, roomCode: null });

      ws.on('message', (rawData) => {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(String(rawData));
        } catch {
          this.sendJson(ws, {
            type: 'error',
            code: 'INVALID_JSON',
            message: 'Format pesan Cast tidak valid.',
          });
          return;
        }

        const parsed = clientMessageSchema.safeParse(parsedJson);
        if (!parsed.success) {
          this.sendJson(ws, {
            type: 'error',
            code: 'INVALID_PAYLOAD',
            message: parsed.error.issues[0]?.message || 'Perintah Cast tidak valid.',
          });
          return;
        }

        this.handleMessage(ws, parsed.data);
      });

      ws.on('close', () => {
        this.detachSocket(ws);
      });

      ws.on('error', () => {
        this.detachSocket(ws);
      });
    });

    return wss;
  }

  private handleMessage(ws: WebSocket, msg: z.infer<typeof clientMessageSchema>): void {
    const meta = this.socketMeta.get(ws) ?? { role: null, roomCode: null };
    this.socketMeta.set(ws, meta);

    if (msg.type === 'ping') {
      this.sendJson(ws, { type: 'pong', ts: Date.now() });
      return;
    }

    if (msg.type === 'leave') {
      this.detachSocket(ws);
      return;
    }

    if (msg.type === 'receiver:register') {
      this.evictExpiredRooms();
      this.detachSocket(ws);

      const requestedCode = msg.code ? normalizeCastCode(msg.code) : '';
      const deviceName = msg.deviceName?.trim() || 'Layar Penerima';

      let room: CastRoom | undefined;
      if (requestedCode.length === 6) {
        room = this.rooms.get(requestedCode);
      }

      if (!room) {
        const code = requestedCode.length === 6 ? requestedCode : this.generateUniqueCode();
        room = {
          code,
          receiver: ws,
          receiverName: deviceName,
          senders: new Set(),
          media: null,
          playback: { ...INITIAL_CAST_PLAYBACK },
          updatedAt: Date.now(),
        };
        this.rooms.set(code, room);
      } else {
        if (room.receiver && room.receiver !== ws && room.receiver.readyState === WebSocket.OPEN) {
          this.sendJson(room.receiver, {
            type: 'error',
            code: 'RECEIVER_REPLACED',
            message: 'Sesi layar penerima dipindahkan ke perangkat lain.',
          });
          const oldMeta = this.socketMeta.get(room.receiver);
          if (oldMeta) {
            oldMeta.roomCode = null;
            oldMeta.role = null;
          }
        }
        room.receiver = ws;
        room.receiverName = deviceName;
        room.updatedAt = Date.now();
      }

      meta.role = 'receiver';
      meta.roomCode = room.code;
      this.broadcastRoomState(room);
      return;
    }

    if (msg.type === 'receiver:rename') {
      if (meta.role !== 'receiver' || !meta.roomCode) return;
      const room = this.rooms.get(meta.roomCode);
      if (!room) return;
      room.receiverName = msg.deviceName.trim();
      room.updatedAt = Date.now();
      this.broadcastRoomState(room);
      return;
    }

    if (msg.type === 'receiver:state') {
      if (meta.role !== 'receiver' || !meta.roomCode) return;
      const room = this.rooms.get(meta.roomCode);
      if (!room) return;
      room.playback = {
        ...room.playback,
        ...msg.state,
      };
      room.updatedAt = Date.now();
      this.broadcastRoomState(room);
      return;
    }

    if (msg.type === 'sender:create') {
      this.evictExpiredRooms();
      this.detachSocket(ws);

      const code = this.generateUniqueCode();
      const room: CastRoom = {
        code,
        receiver: null,
        receiverName: 'Menunggu layar penerima',
        senders: new Set([ws]),
        media: msg.media,
        playback: {
          ...INITIAL_CAST_PLAYBACK,
          status: 'loading',
          currentTime: msg.media.startTime ?? 0,
          subtitleIndex: msg.media.subtitleIndex ?? -1,
        },
        updatedAt: Date.now(),
      };
      this.rooms.set(code, room);
      meta.role = 'sender';
      meta.roomCode = code;
      this.broadcastRoomState(room);
      return;
    }

    if (msg.type === 'sender:join') {
      const code = normalizeCastCode(msg.code);
      const room = this.rooms.get(code);
      if (!room) {
        this.sendJson(ws, {
          type: 'error',
          code: 'ROOM_NOT_FOUND',
          message: `Kode layar "${code}" tidak ditemukan. Pastikan mode Layar Penerima sudah dibuka di TV atau laptop tujuan.`,
        });
        return;
      }

      this.detachSocket(ws);
      room.senders.add(ws);
      meta.role = 'sender';
      meta.roomCode = room.code;

      if (msg.media) {
        room.media = msg.media;
        room.playback = {
          ...room.playback,
          status: 'loading',
          currentTime: msg.media.startTime ?? 0,
          subtitleIndex: msg.media.subtitleIndex ?? -1,
          errorMessage: undefined,
        };
      }
      room.updatedAt = Date.now();
      this.broadcastRoomState(room);
      return;
    }

    if (msg.type === 'sender:load') {
      if (meta.role !== 'sender' || !meta.roomCode) return;
      const room = this.rooms.get(meta.roomCode);
      if (!room) return;
      room.media = msg.media;
      room.playback = {
        ...room.playback,
        status: 'loading',
        currentTime: msg.media.startTime ?? 0,
        subtitleIndex: msg.media.subtitleIndex ?? -1,
        errorMessage: undefined,
      };
      room.updatedAt = Date.now();
      this.broadcastRoomState(room);
      return;
    }

    if (msg.type === 'sender:command') {
      if (meta.role !== 'sender' || !meta.roomCode) return;
      const room = this.rooms.get(meta.roomCode);
      if (!room) return;

      if (msg.command.action === 'stop') {
        room.media = null;
        room.playback = { ...INITIAL_CAST_PLAYBACK };
        room.updatedAt = Date.now();
        this.sendJson(room.receiver, { type: 'receiver:command', command: msg.command });
        this.broadcastRoomState(room);
        return;
      }

      if (msg.command.action === 'seek') {
        room.playback.currentTime = msg.command.time;
      } else if (msg.command.action === 'setVolume') {
        room.playback.volume = msg.command.volume;
        room.playback.muted = msg.command.volume === 0;
      } else if (msg.command.action === 'setMuted') {
        room.playback.muted = msg.command.muted;
      } else if (msg.command.action === 'setRate') {
        room.playback.playbackRate = msg.command.rate;
      } else if (msg.command.action === 'setSubtitle') {
        room.playback.subtitleIndex = msg.command.index;
      }

      room.updatedAt = Date.now();
      this.sendJson(room.receiver, { type: 'receiver:command', command: msg.command });
      this.broadcastRoomState(room);
    }
  }
}

function buildCastAllowedOrigins(req: Request): Set<string> {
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

export function createCastRestRouter(hub: CastHub): Router {
  const router = Router();

  router.use((req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    const allowedOrigins = buildCastAllowedOrigins(req);
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  router.get('/rooms/:code', (req: Request, res: Response) => {
    const rawCode = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;
    const snapshot = hub.getRoomSnapshot(rawCode || '');
    if (!snapshot) {
      res.status(404).json({
        ok: false,
        code: 'ROOM_NOT_FOUND',
        message: 'Kode layar transmisi tidak ditemukan.',
      });
      return;
    }
    res.json({ ok: true, room: snapshot });
  });

  return router;
}
