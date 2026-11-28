import type { SafeStreamSubtitle } from './valora';

export interface CastMediaPayload {
  title: string;
  episodeTitle?: string;
  image?: string;
  streamUrl: string;
  streamType: string;
  server: string;
  quality?: string;
  subtitles?: SafeStreamSubtitle[];
  subtitleIndex?: number;
  startTime?: number;
}

export type CastPlaybackStatus =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'ended'
  | 'error';

export interface CastPlaybackState {
  status: CastPlaybackStatus;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  subtitleIndex: number;
  errorMessage?: string;
}

export interface CastRoomSnapshot {
  code: string;
  receiverConnected: boolean;
  receiverName: string;
  senderCount: number;
  media: CastMediaPayload | null;
  playback: CastPlaybackState;
  updatedAt: number;
}

export type CastRemoteCommand =
  | { action: 'play' }
  | { action: 'pause' }
  | { action: 'seek'; time: number }
  | { action: 'setVolume'; volume: number }
  | { action: 'setMuted'; muted: boolean }
  | { action: 'setRate'; rate: number }
  | { action: 'setSubtitle'; index: number }
  | { action: 'stop' };

export type ClientCastMessage =
  | { type: 'receiver:register'; code?: string; deviceName?: string }
  | { type: 'receiver:rename'; deviceName: string }
  | { type: 'receiver:state'; state: Partial<CastPlaybackState> }
  | { type: 'sender:create'; media: CastMediaPayload }
  | { type: 'sender:join'; code: string; media?: CastMediaPayload }
  | { type: 'sender:load'; media: CastMediaPayload }
  | { type: 'sender:command'; command: CastRemoteCommand }
  | { type: 'leave' }
  | { type: 'ping' };

export type ServerCastMessage =
  | { type: 'room:state'; room: CastRoomSnapshot }
  | { type: 'receiver:command'; command: CastRemoteCommand }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong'; ts: number };

export const INITIAL_CAST_PLAYBACK: CastPlaybackState = {
  status: 'idle',
  currentTime: 0,
  duration: 0,
  volume: 1,
  muted: false,
  playbackRate: 1,
  subtitleIndex: -1,
};

export function formatCastCode(code: string): string {
  const cleaned = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
  if (cleaned.length <= 3) return cleaned;
  return `${cleaned.slice(0, 3)} ${cleaned.slice(3)}`;
}

export function normalizeCastCode(input: string): string {
  return input.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
}
