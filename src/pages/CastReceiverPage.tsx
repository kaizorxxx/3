import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Cast,
  Check,
  Copy,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Tv,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  buildReceiverUrl,
  CastSocketClient,
  detectDeviceLabel,
  type CastConnectionState,
} from '../services/castClient';
import { isBackendMediaUrl, resolveMediaUrl } from '../services/apiConfig';
import { formatTime } from '../services/playback';
import {
  formatCastCode,
  type CastMediaPayload,
  type CastRemoteCommand,
  type CastRoomSnapshot,
} from '../types/cast';

interface CastReceiverPageProps {
  initialCode?: string;
  onExit: () => void;
}

export function CastReceiverPage({ initialCode, onExit }: CastReceiverPageProps) {
  const [deviceName, setDeviceName] = useState(() => detectDeviceLabel());
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(deviceName);
  const [connectionState, setConnectionState] = useState<CastConnectionState>('connecting');
  const [room, setRoom] = useState<CastRoomSnapshot | null>(null);
  const [socketError, setSocketError] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  const [needsGesture, setNeedsGesture] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [localPlaying, setLocalPlaying] = useState(false);
  const [localMuted, setLocalMuted] = useState(false);
  const [localCurrentTime, setLocalCurrentTime] = useState(0);
  const [localDuration, setLocalDuration] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const clientRef = useRef<CastSocketClient | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const roomCodeRef = useRef<string | undefined>(initialCode);
  const deviceNameRef = useRef<string>(deviceName);
  const lastLoadedStreamKeyRef = useRef<string | null>(null);
  const lastReportTsRef = useRef<number>(0);

  deviceNameRef.current = deviceName;

  const sendPlaybackReport = useCallback(
    (force = false, override?: Partial<CastRoomSnapshot['playback']>) => {
      const now = Date.now();
      if (!force && now - lastReportTsRef.current < 900) return;
      lastReportTsRef.current = now;

      const video = videoRef.current;
      const currentTime = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
      const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
      const status =
        override?.status ??
        (!video || !video.getAttribute('src')
          ? 'idle'
          : video.ended
            ? 'ended'
            : video.paused
              ? 'paused'
              : 'playing');

      clientRef.current?.send({
        type: 'receiver:state',
        state: {
          status,
          currentTime,
          duration,
          volume: video ? video.volume : 1,
          muted: video ? video.muted : false,
          playbackRate: video ? video.playbackRate : 1,
          ...override,
        },
      });
    },
    []
  );

  const applySubtitleIndex = useCallback((idx: number) => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i += 1) {
      tracks[i].mode = i === idx ? 'showing' : 'disabled';
    }
  }, []);

  const handleRemoteCommand = useCallback(
    (command: CastRemoteCommand) => {
      const video = videoRef.current;
      if (command.action === 'stop') {
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }
        if (video) {
          video.pause();
          video.removeAttribute('src');
          video.load();
        }
        lastLoadedStreamKeyRef.current = null;
        setNeedsGesture(false);
        setMediaError(null);
        setLocalPlaying(false);
        return;
      }

      if (!video) return;

      switch (command.action) {
        case 'play':
          video
            .play()
            .then(() => {
              setNeedsGesture(false);
              sendPlaybackReport(true, { status: 'playing' });
            })
            .catch(() => {
              setNeedsGesture(true);
            });
          break;
        case 'pause':
          video.pause();
          sendPlaybackReport(true, { status: 'paused' });
          break;
        case 'seek':
          if (Number.isFinite(command.time)) {
            video.currentTime = Math.max(0, command.time);
            setLocalCurrentTime(video.currentTime);
            sendPlaybackReport(true);
          }
          break;
        case 'setVolume':
          video.volume = Math.max(0, Math.min(1, command.volume));
          video.muted = video.volume === 0;
          setLocalMuted(video.muted);
          sendPlaybackReport(true);
          break;
        case 'setMuted':
          video.muted = command.muted;
          setLocalMuted(command.muted);
          sendPlaybackReport(true);
          break;
        case 'setRate':
          video.playbackRate = command.rate;
          sendPlaybackReport(true);
          break;
        case 'setSubtitle':
          applySubtitleIndex(command.index);
          sendPlaybackReport(true, { subtitleIndex: command.index });
          break;
      }
    },
    [applySubtitleIndex, sendPlaybackReport]
  );

  // Connect WebSocket receiver session
  useEffect(() => {
    const client = new CastSocketClient({
      onConnectionChange: (state) => setConnectionState(state),
      onOpen: () => {
        setSocketError(null);
        client.send({
          type: 'receiver:register',
          code: roomCodeRef.current,
          deviceName: deviceNameRef.current,
        });
      },
      onMessage: (msg) => {
        if (msg.type === 'room:state') {
          roomCodeRef.current = msg.room.code;
          setRoom(msg.room);
          setSocketError(null);
        } else if (msg.type === 'receiver:command') {
          handleRemoteCommand(msg.command);
        } else if (msg.type === 'error') {
          setSocketError(msg.message);
        }
      },
    });

    clientRef.current = client;
    client.connect();

    return () => {
      client.close();
      clientRef.current = null;
    };
  }, [handleRemoteCommand]);

  // Generate QR code for pairing URL
  useEffect(() => {
    if (!room?.code) {
      setQrDataUrl(null);
      return;
    }
    const url = buildReceiverUrl(room.code);
    let cancelled = false;
    QRCode.toDataURL(url, {
      width: 240,
      margin: 2,
      color: {
        dark: '#111318',
        light: '#E2E2E9',
      },
    })
      .then((data) => {
        if (!cancelled) setQrDataUrl(data);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [room?.code]);

  // Attach/update video stream when room.media changes
  const activeMedia: CastMediaPayload | null = room?.media ?? null;
  useEffect(() => {
    const video = videoRef.current;
    if (!activeMedia) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      lastLoadedStreamKeyRef.current = null;
      setNeedsGesture(false);
      setMediaError(null);
      setLocalPlaying(false);
      setLocalCurrentTime(0);
      setLocalDuration(0);
      return;
    }

    if (!video) return;

    const streamKey = `${activeMedia.streamUrl}::${activeMedia.streamType}`;
    if (lastLoadedStreamKeyRef.current === streamKey) {
      return;
    }
    lastLoadedStreamKeyRef.current = streamKey;
    setMediaError(null);
    setNeedsGesture(false);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const startPlayback = () => {
      if (activeMedia.startTime && activeMedia.startTime > 3 && Number.isFinite(video.duration)) {
        if (activeMedia.startTime < video.duration - 5) {
          video.currentTime = activeMedia.startTime;
        }
      }
      if (typeof activeMedia.subtitleIndex === 'number') {
        applySubtitleIndex(activeMedia.subtitleIndex);
      }
      video
        .play()
        .then(() => {
          setNeedsGesture(false);
          sendPlaybackReport(true, { status: 'playing' });
        })
        .catch(() => {
          setNeedsGesture(true);
          sendPlaybackReport(true, { status: 'paused' });
        });
    };

    const resolvedStreamUrl = resolveMediaUrl(activeMedia.streamUrl);
    const isHls =
      activeMedia.streamType.toLowerCase().includes('m3u8') ||
      activeMedia.streamType.toLowerCase().includes('hls') ||
      resolvedStreamUrl.toLowerCase().includes('.m3u8');

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hlsRef.current = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, startPlayback);
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal) {
          const msg = 'Gagal memutar stream HLS pada layar penerima. Coba ganti server dari perangkat pengirim.';
          setMediaError(msg);
          sendPlaybackReport(true, { status: 'error', errorMessage: msg });
        }
      });
      hls.loadSource(resolvedStreamUrl);
      hls.attachMedia(video);
    } else {
      video.src = resolvedStreamUrl;
      video.addEventListener('loadedmetadata', startPlayback, { once: true });
      video.load();
    }
  }, [activeMedia, applySubtitleIndex, sendPlaybackReport]);

  // Cleanup HLS on unmount
  useEffect(() => {
    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, []);

  // Track fullscreen changes
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await containerRef.current.requestFullscreen();
      }
    } catch {
      // Ignore browser fullscreen denial
    }
  };

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nameDraft.trim();
    if (!cleaned) return;
    setDeviceName(cleaned);
    setEditingName(false);
    clientRef.current?.send({ type: 'receiver:rename', deviceName: cleaned });
  };

  const copyValue = async (val: string, kind: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(val);
      setCopied(kind);
      window.setTimeout(() => setCopied((prev) => (prev === kind ? null : prev)), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#C4C6D0] hover:text-[#E2E2E9] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Keluar Mode Layar Penerima</span>
        </button>

        <div className="flex items-center gap-2 text-xs text-[#8E9099]">
          <Tv className="w-4 h-4 text-[#A8C7FA]" aria-hidden="true" />
          <span className="text-[#E2E2E9] font-medium">{deviceName}</span>
          {room?.code && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-[#A8C7FA]">
                {formatCastCode(room.code)}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Active Playback Viewport */}
      {activeMedia ? (
        <div
          ref={containerRef}
          className="relative w-full aspect-video rounded-3xl overflow-hidden bg-black border border-white/[0.1] mui-elevation-2"
        >
          <video
            ref={videoRef}
            className="w-full h-full object-contain bg-black"
            playsInline
            crossOrigin={
              isBackendMediaUrl(resolveMediaUrl(activeMedia.streamUrl))
                ? 'anonymous'
                : undefined
            }
            onPlay={() => {
              setLocalPlaying(true);
              setNeedsGesture(false);
              sendPlaybackReport(true, { status: 'playing' });
            }}
            onPause={() => {
              setLocalPlaying(false);
              sendPlaybackReport(true, { status: 'paused' });
            }}
            onWaiting={() => sendPlaybackReport(true, { status: 'loading' })}
            onEnded={() => {
              setLocalPlaying(false);
              sendPlaybackReport(true, { status: 'ended' });
            }}
            onLoadedMetadata={(e) => {
              const vid = e.currentTarget;
              if (Number.isFinite(vid.duration)) {
                setLocalDuration(vid.duration);
              }
              sendPlaybackReport(true);
            }}
            onTimeUpdate={(e) => {
              const vid = e.currentTarget;
              setLocalCurrentTime(vid.currentTime);
              if (Number.isFinite(vid.duration)) {
                setLocalDuration(vid.duration);
              }
              sendPlaybackReport(false);
            }}
            onError={() => {
              if (!videoRef.current?.getAttribute('src') && !hlsRef.current) return;
              const msg = 'Media gagal diputar di layar penerima. Coba pilih server lain dari pengirim.';
              setMediaError(msg);
              sendPlaybackReport(true, { status: 'error', errorMessage: msg });
            }}
          >
            {activeMedia.subtitles?.map((sub, idx) => (
              <track
                key={`${sub.uri}-${idx}`}
                kind="subtitles"
                label={sub.title}
                srcLang={sub.language || 'und'}
                src={resolveMediaUrl(sub.uri)}
              />
            ))}
          </video>

          {/* Autoplay gesture unblock overlay */}
          {needsGesture && !mediaError && (
            <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center p-6 text-center gap-4">
              <div className="space-y-1 max-w-md">
                <p className="text-xs font-medium text-[#A8C7FA]">Siap Diputar di Layar Ini</p>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-[#E2E2E9]">
                  {activeMedia.title}
                </h2>
                {activeMedia.episodeTitle && (
                  <p className="text-sm text-[#C4C6D0]">{activeMedia.episodeTitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  const vid = videoRef.current;
                  if (!vid) return;
                  vid
                    .play()
                    .then(() => {
                      setNeedsGesture(false);
                      sendPlaybackReport(true, { status: 'playing' });
                    })
                    .catch(() => {
                      // Keep gesture button visible
                    });
                }}
                className="min-h-[48px] px-6 py-3 rounded-full bg-[#A8C7FA] text-[#062E6F] text-sm font-semibold hover:bg-[#D3E3FD] transition-colors inline-flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                <span>Mulai Putar Sekarang</span>
              </button>
            </div>
          )}

          {/* Error overlay */}
          {mediaError && (
            <div className="absolute inset-0 bg-[#111318]/90 flex flex-col items-center justify-center p-6 text-center gap-3">
              <p className="text-sm font-semibold text-[#FFB4AB]">Pemutaran Gagal</p>
              <p className="text-xs text-[#C4C6D0] max-w-md">{mediaError}</p>
            </div>
          )}

          {/* Minimal TV/Laptop Receiver Controls Bar */}
          {!needsGesture && !mediaError && (
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-5 pb-4 pt-12 flex items-center justify-between gap-4">
              <div className="min-w-0 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const vid = videoRef.current;
                    if (!vid) return;
                    if (vid.paused) void vid.play();
                    else vid.pause();
                  }}
                  aria-label={localPlaying ? 'Jeda' : 'Putar'}
                  className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer"
                >
                  {localPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white truncate">{activeMedia.title}</p>
                  <p className="text-xs font-mono tabular-nums text-[#C4C6D0]">
                    {formatTime(localCurrentTime)} / {formatTime(localDuration)}
                    {activeMedia.quality ? ` · ${activeMedia.quality}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const vid = videoRef.current;
                    if (!vid) return;
                    vid.muted = !vid.muted;
                    setLocalMuted(vid.muted);
                    sendPlaybackReport(true);
                  }}
                  aria-label={localMuted ? 'Nyalakan suara' : 'Bisukan'}
                  className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                >
                  {localMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => void toggleFullscreen()}
                  aria-label={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
                  className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                >
                  {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Standby Pairing Screen (Readable on Smart TV / Laptop / Tablet) */
        <section className="rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 p-6 sm:p-10">
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_260px] gap-8 items-center">
            <div className="space-y-6">
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#A8C7FA] flex items-center gap-1.5">
                  <Cast className="w-4 h-4" aria-hidden="true" />
                  <span>Mode Layar Penerima</span>
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#E2E2E9] [text-wrap:balance]">
                  Siap Menerima Transmisi dari Perangkat Lain
                </h1>
                <p className="text-sm text-[#C4C6D0] max-w-xl leading-relaxed">
                  Buka film di HP atau perangkat lain, ketuk ikon <strong>Cast</strong> pada pemutar video, lalu masukkan kode layar di bawah ini untuk memutar dan mengontrol video di layar ini.
                </p>
              </div>

              {/* Big Pairing Code */}
              <div className="rounded-2xl bg-[#1D2026] border border-white/[0.08] p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs text-[#8E9099]">Kode Layar</p>
                  {room?.code ? (
                    <p className="font-mono text-3xl sm:text-4xl font-bold tracking-[0.18em] tabular-nums text-[#E2E2E9]">
                      {formatCastCode(room.code)}
                    </p>
                  ) : (
                    <div className="flex items-center gap-2 text-sm text-[#C4C6D0] py-1">
                      <RefreshCw className="w-4 h-4 animate-spin text-[#A8C7FA]" aria-hidden="true" />
                      <span>Menyiapkan kode transmisi...</span>
                    </div>
                  )}
                </div>

                {room?.code && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void copyValue(room.code, 'code')}
                      className="min-h-[42px] px-4 py-2 text-xs font-semibold rounded-full bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copied === 'code' ? (
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{copied === 'code' ? 'Kode Disalin' : 'Salin Kode'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyValue(buildReceiverUrl(room.code), 'link')}
                      className="min-h-[42px] px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copied === 'link' ? (
                        <Check className="w-3.5 h-3.5 text-[#A8C7FA]" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{copied === 'link' ? 'Link Disalin' : 'Salin Link'}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Editable Device Name & Connection Status */}
              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/[0.08]">
                {editingName ? (
                  <form onSubmit={handleSaveName} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      maxLength={48}
                      aria-label="Nama layar penerima"
                      className="h-10 px-3.5 rounded-xl bg-[#1D2026] border border-[#44474F] text-sm text-[#E2E2E9] focus:outline-none focus:border-[#A8C7FA]"
                    />
                    <button
                      type="submit"
                      className="min-h-[40px] px-3.5 rounded-xl bg-[#A8C7FA] text-[#062E6F] text-xs font-semibold cursor-pointer"
                    >
                      Simpan
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-[#8E9099]">
                    <span>Nama layar:</span>
                    <span className="text-[#E2E2E9] font-medium">{deviceName}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNameDraft(deviceName);
                        setEditingName(true);
                      }}
                      className="text-[#A8C7FA] hover:text-[#D3E3FD] font-medium ml-1 cursor-pointer"
                    >
                      Ubah
                    </button>
                  </div>
                )}

                <p className="text-xs text-[#8E9099] tabular-nums">
                  {connectionState === 'connected'
                    ? room && room.senderCount > 0
                      ? `Terhubung dengan ${room.senderCount} pengirim · Menunggu film`
                      : 'Siap terhubung · Menunggu perangkat pengirim'
                    : connectionState === 'connecting'
                      ? 'Menghubungkan ke server transmisi...'
                      : 'Koneksi terputus, mencoba menyambung ulang...'}
                </p>
              </div>

              {socketError && (
                <p className="text-xs text-[#FFB4AB]">{socketError}</p>
              )}
            </div>

            {/* QR Code Column */}
            <div className="flex flex-col items-center justify-center gap-3 p-5 rounded-2xl bg-[#1D2026] border border-white/[0.08]">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={room?.code ? `QR Code Layar ${room.code}` : 'QR Code Layar'}
                  className="w-44 h-44 rounded-2xl bg-[#E2E2E9] p-2"
                />
              ) : (
                <div className="w-44 h-44 rounded-2xl bg-[#272B33] animate-pulse" />
              )}
              <p className="text-xs text-[#8E9099] text-center">
                Link cepat layar penerima ini
              </p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
