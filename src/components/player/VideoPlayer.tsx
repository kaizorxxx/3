import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  Cast,
  Download,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SkipForward,
  Subtitles,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CastModal } from './CastModal';
import {
  CastSocketClient,
  detectNativeCastCapabilities,
  type ExtendedVideoElement,
} from '../../services/castClient';
import { isBackendMediaUrl, toRelativeApiPath } from '../../services/apiConfig';
import {
  buildStreamDownloadUrl,
  classifyStreamCompatibility,
  detectBrowserPlaybackCapabilities,
  formatTime,
  isStreamDownloadable,
} from '../../services/playback';
import {
  formatCastCode,
  type CastMediaPayload,
  type CastRemoteCommand,
  type CastRoomSnapshot,
} from '../../types/cast';
import type { PlayerPreferences, SafeStream } from '../../types/valora';

interface VideoPlayerProps {
  streams: SafeStream[];
  title: string;
  episodeTitle?: string;
  image?: string;
  initialResumeSeconds?: number;
  preferences: PlayerPreferences;
  nextEpisode?: {
    title: string;
    episodeTitle?: string;
  };
  onPlayNextEpisode?: () => void;
  onPlaybackProgress?: (positionSeconds: number, durationSeconds: number) => void;
  onDownloadStream?: (payload: {
    server: string;
    quality?: string;
    format: string;
    downloadUrl: string;
  }) => void;
  onRetryStreams?: () => void;
}

const NEXT_EPISODE_LEAD_SECONDS = 600; // 10 minutes before end
const AUTO_NEXT_COUNTDOWN_SECONDS = 60; // 1 minute post-roll countdown

export function VideoPlayer({
  streams,
  title,
  episodeTitle,
  image,
  initialResumeSeconds = 0,
  preferences,
  nextEpisode,
  onPlayNextEpisode,
  onPlaybackProgress,
  onDownloadStream,
  onRetryStreams,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const castClientRef = useRef<CastSocketClient | null>(null);
  const hasStartedPlayingRef = useRef(false);
  const lastSavedSecRef = useRef(0);

  const capabilities = useMemo(() => detectBrowserPlaybackCapabilities(), []);
  const nativeCastCapabilities = useMemo(() => detectNativeCastCapabilities(), []);

  // Prefer MP4/HLS streams over MKV on initial load for maximum browser codec compatibility
  const initialIndex = useMemo(() => {
    const firstPreferred = streams.findIndex((s) => {
      const comp = classifyStreamCompatibility(s, capabilities);
      const isMkv = s.type.toLowerCase().includes('mkv') || s.link.toLowerCase().includes('.mkv');
      return comp.supported && !isMkv;
    });
    if (firstPreferred >= 0) return firstPreferred;

    const firstSupported = streams.findIndex(
      (s) => classifyStreamCompatibility(s, capabilities).supported
    );
    return firstSupported >= 0 ? firstSupported : 0;
  }, [streams, capabilities]);

  const [selectedIndex, setSelectedIndex] = useState(initialIndex);
  const [selectedSubtitleIdx, setSelectedSubtitleIdx] = useState<number>(-1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [forcedHlsIndex, setForcedHlsIndex] = useState<number | null>(null);
  const [directFallbackIndices, setDirectFallbackIndices] = useState<Record<number, boolean>>({});
  const [failoverNotice, setFailoverNotice] = useState<string | null>(null);

  const triedAutoIndicesRef = useRef<Set<number>>(new Set());
  const manualSelectionRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isMuted, setIsMuted] = useState(preferences.defaultMuted);
  const [volume, setVolume] = useState(preferences.defaultMuted ? 0 : 1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [nextDismissed, setNextDismissed] = useState(false);
  const [autoNextCountdown, setAutoNextCountdown] = useState<number | null>(null);
  const autoNextTriggeredRef = useRef(false);

  // Cast / Transmisi state (Native Remote Playback + Cross-Device WebSocket Cast)
  const [castModalOpen, setCastModalOpen] = useState(false);
  const [nativeRemoteState, setNativeRemoteState] = useState<
    'disconnected' | 'connecting' | 'connected'
  >('disconnected');
  const [activeCastRoom, setActiveCastRoom] = useState<CastRoomSnapshot | null>(null);
  const [castError, setCastError] = useState<string | null>(null);
  const [connectingCastRoom, setConnectingCastRoom] = useState(false);

  useEffect(() => {
    triedAutoIndicesRef.current = new Set([initialIndex]);
    manualSelectionRef.current = false;
    autoNextTriggeredRef.current = false;
    setForcedHlsIndex(null);
    setDirectFallbackIndices({});
    setFailoverNotice(null);
    setNextDismissed(false);
    setAutoNextCountdown(null);
    setSelectedIndex(initialIndex);
  }, [initialIndex, streams, episodeTitle]);

  const activeStream = streams[selectedIndex];
  const isUsingDirectFallback = Boolean(
    activeStream?.directLink && directFallbackIndices[selectedIndex]
  );
  const effectiveStreamUrl = activeStream
    ? isUsingDirectFallback && activeStream.directLink
      ? activeStream.directLink
      : activeStream.link
    : '';
  const compatibility = useMemo(() => {
    if (!activeStream) return null;
    if (forcedHlsIndex === selectedIndex && capabilities.hlsViaHlsJs) {
      return {
        supported: true,
        mode: 'hls-js' as const,
        formatLabel: 'HLS (m3u8)',
      };
    }
    return classifyStreamCompatibility(activeStream, capabilities);
  }, [activeStream, capabilities, forcedHlsIndex, selectedIndex]);

  const selectServerManually = (idx: number) => {
    manualSelectionRef.current = true;
    setFailoverNotice(null);
    setForcedHlsIndex(null);
    setSelectedIndex(idx);
  };

  const tryAutoFailover = (failedServerName: string): boolean => {
    if (manualSelectionRef.current || hasStartedPlayingRef.current) {
      return false;
    }
    const nextIdx = streams.findIndex((s, idx) => {
      if (triedAutoIndicesRef.current.has(idx)) return false;
      return classifyStreamCompatibility(s, capabilities).supported;
    });
    if (nextIdx < 0) return false;

    triedAutoIndicesRef.current.add(nextIdx);
    const nextServerName = streams[nextIdx]?.server || `Server ${nextIdx + 1}`;
    setFailoverNotice(
      `Server "${failedServerName}" gagal dimuat, beralih otomatis ke "${nextServerName}"...`
    );
    setForcedHlsIndex(null);
    setSelectedIndex(nextIdx);
    return true;
  };

  // Sync preferred subtitle when active stream changes
  useEffect(() => {
    const subs = activeStream?.subtitles || [];
    if (subs.length === 0) {
      setSelectedSubtitleIdx(-1);
      return;
    }
    const prefLang = preferences.preferredSubtitleLang.toLowerCase();
    const match = subs.findIndex(
      (s) =>
        s.language?.toLowerCase().includes(prefLang) ||
        s.title.toLowerCase().includes(prefLang)
    );
    setSelectedSubtitleIdx(match >= 0 ? match : -1);
  }, [activeStream, preferences.preferredSubtitleLang]);

  // Attach media source whenever active stream or reloadNonce changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeStream || !compatibility) return;

    // Clean up previous HLS instance
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    hasStartedPlayingRef.current = false;
    setPlaybackError(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);

    if (!compatibility.supported) {
      video.removeAttribute('src');
      video.load();
      setIsBuffering(false);
      return;
    }

    setIsBuffering(true);
    video.muted = isMuted;
    video.playbackRate = playbackRate;

    const seekOnReady = () => {
      if (initialResumeSeconds > 5 && Number.isFinite(video.duration)) {
        if (initialResumeSeconds < video.duration - 10) {
          video.currentTime = initialResumeSeconds;
        }
      }
      if (preferences.autoplay) {
        video.play().catch(() => {
          // Autoplay may be blocked by browser policy; keep play control ready
        });
      }
    };

    if (compatibility.mode === 'hls-js') {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
      });
      hlsRef.current = hls;

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setIsBuffering(false);
        seekOnReady();
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          setIsBuffering(false);
          hls.destroy();
          hlsRef.current = null;

          // If proxy HLS failed (e.g. serverless datacenter IP blocked), try direct browser URL once
          if (
            data.type === Hls.ErrorTypes.NETWORK_ERROR &&
            !isUsingDirectFallback &&
            activeStream.directLink
          ) {
            setFailoverNotice(
              `Proxy server ditolak sumber untuk "${activeStream.server}" — mencoba pemutaran langsung dari browser...`
            );
            setDirectFallbackIndices((prev) => ({ ...prev, [selectedIndex]: true }));
            return;
          }

          if (tryAutoFailover(activeStream.server)) {
            return;
          }

          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            setPlaybackError(
              'Gagal memuat playlist atau segmen HLS dari server sumber. Link mungkin sudah kedaluwarsa atau server sedang sibuk. Coba pilih server lain atau muat ulang.'
            );
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            setPlaybackError('Terjadi gangguan decoding media HLS pada browser. Coba pilih server lain.');
          } else {
            setPlaybackError('Stream HLS tidak dapat diputar. Coba server lain yang tersedia.');
          }
        }
      });

      hls.loadSource(effectiveStreamUrl);
      hls.attachMedia(video);
    } else {
      video.src = effectiveStreamUrl;
      video.addEventListener('loadedmetadata', seekOnReady, { once: true });
      video.load();
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStream, effectiveStreamUrl, compatibility, reloadNonce]);

  // Sync HTML5 text track visibility with selectedSubtitleIdx
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i += 1) {
      tracks[i].mode = i === selectedSubtitleIdx ? 'showing' : 'disabled';
    }
  }, [selectedSubtitleIdx, activeStream]);

  // Auto-advance countdown once video finishes (Netflix-style post-roll)
  useEffect(() => {
    if (autoNextCountdown === null) return;
    if (autoNextCountdown <= 0) {
      if (!autoNextTriggeredRef.current && onPlayNextEpisode) {
        autoNextTriggeredRef.current = true;
        onPlayNextEpisode();
      }
      return;
    }
    const timer = window.setTimeout(() => {
      setAutoNextCountdown((prev) => (prev === null ? null : Math.max(0, prev - 1)));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [autoNextCountdown, onPlayNextEpisode]);

  // Track fullscreen changes
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Track W3C Remote Playback (Chromecast / Google TV) connection state
  useEffect(() => {
    const video = videoRef.current as ExtendedVideoElement | null;
    const remote = video?.remote;
    if (!remote || typeof remote.addEventListener !== 'function') return;

    const syncRemoteState = () => {
      setNativeRemoteState(remote.state || 'disconnected');
    };
    syncRemoteState();
    remote.addEventListener('connecting', syncRemoteState);
    remote.addEventListener('connect', syncRemoteState);
    remote.addEventListener('disconnect', syncRemoteState);

    return () => {
      remote.removeEventListener?.('connecting', syncRemoteState);
      remote.removeEventListener?.('connect', syncRemoteState);
      remote.removeEventListener?.('disconnect', syncRemoteState);
    };
  }, [activeStream]);

  // Cleanup cross-device WebSocket cast session on unmount
  useEffect(() => {
    return () => {
      castClientRef.current?.close();
      castClientRef.current = null;
    };
  }, []);

  const buildCurrentCastMedia = useCallback(
    (startOverride?: number): CastMediaPayload | null => {
      if (!activeStream) return null;
      const vid = videoRef.current;
      const startTime =
        startOverride !== undefined
          ? startOverride
          : vid && Number.isFinite(vid.currentTime)
            ? Math.floor(vid.currentTime)
            : 0;

      return {
        title,
        episodeTitle,
        image,
        streamUrl: toRelativeApiPath(activeStream.link),
        streamType: activeStream.type,
        server: activeStream.server,
        quality: activeStream.quality,
        subtitles: activeStream.subtitles?.map((sub) => ({
          ...sub,
          uri: toRelativeApiPath(sub.uri),
        })),
        subtitleIndex: selectedSubtitleIdx,
        startTime,
      };
    },
    [activeStream, title, episodeTitle, image, selectedSubtitleIdx]
  );

  const ensureCastClient = useCallback(() => {
    if (castClientRef.current) return castClientRef.current;
    const client = new CastSocketClient({
      onMessage: (msg) => {
        if (msg.type === 'room:state') {
          setActiveCastRoom(msg.room);
          setConnectingCastRoom(false);
          setCastError(null);
          if (msg.room.receiverConnected && videoRef.current && !videoRef.current.paused) {
            videoRef.current.pause();
          }
        } else if (msg.type === 'error') {
          setConnectingCastRoom(false);
          setCastError(msg.message);
        }
      },
    });
    castClientRef.current = client;
    client.connect();
    return client;
  }, []);

  const handleCreateCastRoom = useCallback(() => {
    const media = buildCurrentCastMedia();
    if (!media) return;
    setCastError(null);
    setConnectingCastRoom(true);
    const client = ensureCastClient();
    client.send({ type: 'sender:create', media });
  }, [buildCurrentCastMedia, ensureCastClient]);

  const handleJoinCastRoom = useCallback(
    (code: string) => {
      const media = buildCurrentCastMedia();
      if (!media) return;
      setCastError(null);
      setConnectingCastRoom(true);
      const client = ensureCastClient();
      client.send({ type: 'sender:join', code, media });
    },
    [buildCurrentCastMedia, ensureCastClient]
  );

  const sendCastCommand = useCallback((command: CastRemoteCommand) => {
    castClientRef.current?.send({ type: 'sender:command', command });
  }, []);

  const handleDisconnectCastRoom = useCallback(() => {
    const resumeTime = activeCastRoom?.playback.currentTime ?? 0;
    castClientRef.current?.send({ type: 'sender:command', command: { action: 'stop' } });
    castClientRef.current?.close();
    castClientRef.current = null;
    setActiveCastRoom(null);
    setConnectingCastRoom(false);
    setCastError(null);

    const video = videoRef.current;
    if (video && resumeTime > 2 && Number.isFinite(video.duration)) {
      video.currentTime = Math.min(resumeTime, Math.max(0, video.duration - 2));
      setCurrentTime(video.currentTime);
    }
  }, [activeCastRoom]);

  // Push updated server/quality stream to connected receiver automatically
  useEffect(() => {
    if (!activeCastRoom || !activeStream) return;
    if (activeCastRoom.media?.streamUrl === toRelativeApiPath(activeStream.link)) return;
    const media = buildCurrentCastMedia(Math.floor(activeCastRoom.playback.currentTime || 0));
    if (media) {
      castClientRef.current?.send({ type: 'sender:load', media });
    }
  }, [activeStream, activeCastRoom, buildCurrentCastMedia]);

  // Sync subtitle switch to connected receiver
  useEffect(() => {
    if (!activeCastRoom?.receiverConnected) return;
    if (activeCastRoom.playback.subtitleIndex === selectedSubtitleIdx) return;
    sendCastCommand({ action: 'setSubtitle', index: selectedSubtitleIdx });
  }, [selectedSubtitleIdx, activeCastRoom, sendCastCommand]);

  const handlePromptNativeRemote = useCallback(async () => {
    const video = videoRef.current as ExtendedVideoElement | null;
    if (!video?.remote || typeof video.remote.prompt !== 'function') {
      throw new Error(
        'Browser ini belum mendukung Remote Playback API (Chromecast). Gunakan metode Kode / Link Layar di atas untuk cast ke TV atau laptop apa saja.'
      );
    }
    try {
      await video.remote.prompt();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        throw new Error(
          'Tidak ditemukan perangkat Chromecast / Google TV di jaringan Wi-Fi ini. Gunakan metode Kode / Link Layar di atas untuk cast ke Smart TV atau laptop.'
        );
      }
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        return; // User dismissed picker cleanly
      }
      throw new Error(
        'Chromecast dibatasi oleh browser atau iframe saat ini. Gunakan metode Kode / Link Layar di atas untuk tetap mentransmisikan ke TV atau laptop.'
      );
    }
  }, []);

  const handlePromptAirPlay = useCallback(() => {
    const video = videoRef.current as ExtendedVideoElement | null;
    if (video && typeof video.webkitShowPlaybackTargetPicker === 'function') {
      video.webkitShowPlaybackTargetPicker();
    }
  }, []);

  const isRemoteCastingActive = Boolean(activeCastRoom?.receiverConnected);
  const isAnyCastActive = isRemoteCastingActive || nativeRemoteState === 'connected';

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video || !compatibility?.supported) return;
    if (video.paused) {
      video.play().catch(() => {
        setPlaybackError('Browser memblokir pemutaran otomatis atau media gagal dimulai.');
      });
    } else {
      video.pause();
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    const nextTime = Number(e.target.value);
    if (!video || !Number.isFinite(nextTime)) return;
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    const nextVol = Number(e.target.value);
    setVolume(nextVol);
    const nextMuted = nextVol === 0;
    setIsMuted(nextMuted);
    if (video) {
      video.volume = nextVol;
      video.muted = nextMuted;
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (video) {
      video.muted = nextMuted;
      if (!nextMuted && volume === 0) {
        video.volume = 0.8;
        setVolume(0.8);
      }
    }
  };

  const toggleFullscreen = async () => {
    if (!containerRef.current || !capabilities.fullscreen) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await containerRef.current.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejection
    }
  };

  const togglePip = async () => {
    const video = videoRef.current;
    if (!video || !capabilities.pictureInPicture) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP rejection
    }
  };

  const handleRateChange = () => {
    const rates = [1, 1.25, 1.5, 2, 0.75];
    const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    setPlaybackRate(next);
    if (videoRef.current) {
      videoRef.current.playbackRate = next;
    }
  };

  const availableQualities = useMemo(() => {
    return streams
      .map((s, idx) => ({ idx, quality: s.quality, server: s.server }))
      .filter((entry) => Boolean(entry.quality));
  }, [streams]);

  // Netflix-style Next Episode running button window:
  // Appears 10 minutes (600s) before end for standard episodes/movies,
  // or scales cleanly to last 25% (min 60s) for shorter videos under 15 minutes.
  const remainingSeconds = duration > 0 ? Math.max(0, duration - currentTime) : Number.POSITIVE_INFINITY;
  const nextEpisodeWindowSeconds =
    duration >= 900
      ? NEXT_EPISODE_LEAD_SECONDS
      : duration > 60
        ? Math.min(NEXT_EPISODE_LEAD_SECONDS, Math.max(60, Math.round(duration * 0.25)))
        : 0;
  const isInNextEpisodeWindow = Boolean(
    nextEpisode &&
      onPlayNextEpisode &&
      !nextDismissed &&
      !playbackError &&
      !isRemoteCastingActive &&
      (autoNextCountdown !== null ||
        (nextEpisodeWindowSeconds > 0 &&
          currentTime > 5 &&
          remainingSeconds <= nextEpisodeWindowSeconds))
  );
  const nextRunningProgressPct =
    autoNextCountdown !== null
      ? Math.min(
          100,
          Math.max(
            0,
            ((AUTO_NEXT_COUNTDOWN_SECONDS - autoNextCountdown) / AUTO_NEXT_COUNTDOWN_SECONDS) * 100
          )
        )
      : nextEpisodeWindowSeconds > 0
        ? Math.min(
            100,
            Math.max(
              0,
              ((nextEpisodeWindowSeconds - remainingSeconds) / nextEpisodeWindowSeconds) * 100
            )
          )
        : 0;

  if (!activeStream || !compatibility) {
    return null;
  }

  const diagnoseAndHandleVideoError = async (
    mediaErrorCode: number | undefined,
    failedIdx: number,
    stream: SafeStream,
    attemptedUrl: string
  ) => {
    const attemptedViaProxy = isBackendMediaUrl(attemptedUrl);

    // Probe the backend proxy endpoint with HEAD only when the failed attempt used the proxy
    let probeStatus: number | null = null;
    let probeFormat = '';
    let probeContentType = '';

    if (attemptedViaProxy) {
      try {
        const probeRes = await fetch(attemptedUrl, { method: 'HEAD' });
        probeStatus = probeRes.status;
        probeFormat = (probeRes.headers.get('x-valora-stream-format') || '').toLowerCase();
        probeContentType = (probeRes.headers.get('content-type') || '').toLowerCase();
      } catch {
        // Network/offline probe error handled below
      }
    }

    // Ignore stale probe results if user already switched servers
    if (videoRef.current?.getAttribute('src') !== attemptedUrl && forcedHlsIndex !== failedIdx) {
      return;
    }

    // Auto-recover hidden HLS playlists whose URL didn't end with .m3u8
    if (
      probeStatus === 200 &&
      (probeFormat === 'hls' || probeContentType.includes('mpegurl')) &&
      capabilities.hlsViaHlsJs &&
      forcedHlsIndex !== failedIdx
    ) {
      setForcedHlsIndex(failedIdx);
      return;
    }

    // If serverless/proxy IP was rejected (422/403/404/5xx or network error) and stream has
    // a direct URL without custom headers, immediately fall back to playing directly from
    // the user's browser IP (bypasses datacenter IP blocks & serverless payload limits).
    if (
      attemptedViaProxy &&
      stream.directLink &&
      !directFallbackIndices[failedIdx] &&
      (probeStatus === null || probeStatus >= 400)
    ) {
      setFailoverNotice(
        `Server proxy ditolak sumber — mencoba pemutaran langsung untuk "${stream.server}"...`
      );
      setDirectFallbackIndices((prev) => ({ ...prev, [failedIdx]: true }));
      return;
    }

    // Auto-switch to another available server during initial load
    if (tryAutoFailover(stream.server)) {
      return;
    }

    setIsBuffering(false);
    setIsPlaying(false);

    if (probeStatus === 404 || probeStatus === 410) {
      setPlaybackError(
        'Link stream sudah kedaluwarsa atau tidak ditemukan pada server sumber. Muat ulang daftar server atau pilih server lain.'
      );
      return;
    }

    if (probeStatus === 422) {
      setPlaybackError(
        'Server sumber mengembalikan halaman web/blokir atau menolak permintaan stream (bukan file video). Pilih server lain.'
      );
      return;
    }

    if (probeStatus !== null && probeStatus >= 400) {
      setPlaybackError(
        `Server media sumber mengembalikan error HTTP ${probeStatus}. Coba pilih server lain atau muat ulang daftar server.`
      );
      return;
    }

    const isMkvActual =
      probeFormat === 'mkv' ||
      probeContentType.includes('matroska') ||
      stream.type.toLowerCase().includes('mkv');

    if (isMkvActual && (mediaErrorCode === 3 || mediaErrorCode === 4)) {
      setPlaybackError(
        'Browser tidak mendukung codec video/audio di file MKV ini (misalnya 4K/HEVC 10-bit atau audio Dolby/DTS). Coba pilih kualitas 720p/1080p atau server MP4/HLS lainnya.'
      );
      return;
    }

    if (mediaErrorCode === 2) {
      setPlaybackError(
        'Koneksi ke server media sumber terputus atau timeout saat streaming. Coba putar ulang atau pilih server lain.'
      );
      return;
    }

    if (mediaErrorCode === 3) {
      setPlaybackError(
        'Browser gagal mendekode file video ini (codec tidak kompatibel atau stream rusak). Coba pilih kualitas atau server lain.'
      );
      return;
    }

    setPlaybackError(
      'Media gagal diputar oleh browser atau link sumber sedang bermasalah. Coba pilih server lain atau muat ulang stream.'
    );
  };

  return (
    <div className="space-y-6">
      {/* Video Viewport */}
      <div
        ref={containerRef}
        className="relative w-full aspect-video rounded-2xl overflow-hidden bg-black border border-white/[0.1] mui-elevation-2"
      >
        <video
          ref={videoRef}
          className="w-full h-full object-contain bg-black"
          playsInline
          crossOrigin={isBackendMediaUrl(effectiveStreamUrl) ? 'anonymous' : undefined}
          {...({ 'x-webkit-airplay': 'allow' } as Record<string, string>)}
          onClick={togglePlay}
          onPlay={() => setIsPlaying(true)}
          onPlaying={() => {
            hasStartedPlayingRef.current = true;
            setIsPlaying(true);
            setIsBuffering(false);
            setPlaybackError(null);
            setFailoverNotice(null);
          }}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            if (nextEpisode && onPlayNextEpisode && !nextDismissed) {
              setAutoNextCountdown(AUTO_NEXT_COUNTDOWN_SECONDS);
            }
          }}
          onWaiting={() => setIsBuffering(true)}
          onCanPlay={() => setIsBuffering(false)}
          onLoadedMetadata={(e) => {
            const vid = e.currentTarget;
            if (Number.isFinite(vid.duration)) {
              setDuration(vid.duration);
            }
          }}
          onTimeUpdate={(e) => {
            const vid = e.currentTarget;
            const pos = vid.currentTime;
            const dur = Number.isFinite(vid.duration) ? vid.duration : 0;
            setCurrentTime(pos);
            if (dur > 0) setDuration(dur);

            // FR-06 & FR-08: Record progress ONLY after playback genuinely started
            if (
              hasStartedPlayingRef.current &&
              onPlaybackProgress &&
              dur > 15 &&
              Math.abs(pos - lastSavedSecRef.current) >= 10
            ) {
              lastSavedSecRef.current = pos;
              onPlaybackProgress(Math.floor(pos), Math.floor(dur));
            }
          }}
          onError={(e) => {
            const vid = e.currentTarget;
            // Ignore cleanup/detach events when no source is attached
            if (!vid.getAttribute('src') && !hlsRef.current) {
              return;
            }
            // HLS.js manages its own fatal errors
            if (hlsRef.current) {
              return;
            }
            const code = vid.error?.code;
            void diagnoseAndHandleVideoError(code, selectedIndex, activeStream, effectiveStreamUrl);
          }}
        >
          {activeStream.subtitles?.map((sub, idx) => (
            <track
              key={`${sub.uri}-${idx}`}
              kind="subtitles"
              label={sub.title}
              srcLang={sub.language || 'und'}
              src={sub.uri}
            />
          ))}
        </video>

        {/* Buffering Overlay */}
        {isBuffering && compatibility.supported && !playbackError && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/50 pointer-events-none">
            <div className="flex items-center gap-3 px-4 py-2.5 rounded-full bg-[#191C22]/95 border border-white/[0.1] mui-elevation-2 text-sm text-[#E2E2E9]">
              <RefreshCw className="w-4 h-4 animate-spin text-[#A8C7FA]" aria-hidden="true" />
              <span>{failoverNotice || 'Memuat stream...'}</span>
            </div>
          </div>
        )}

        {/* Unsupported Format or Playback Error Overlay */}
        {(!compatibility.supported || playbackError) && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#111318]/95 p-6 text-center">
            <div className="max-w-md space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#4A191F] text-[#FFB4AB] mx-auto flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
              <h3 className="font-display text-base font-semibold text-[#E2E2E9]">
                {!compatibility.supported
                  ? `Format ${compatibility.formatLabel} tidak didukung browser`
                  : 'Pemutaran gagal'}
              </h3>
              <p className="text-sm text-[#C4C6D0] leading-relaxed">
                {playbackError || compatibility.reason}
              </p>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-full bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD] transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Coba Putar Ulang</span>
                </button>
                {onRetryStreams && (
                  <button
                    type="button"
                    onClick={onRetryStreams}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors cursor-pointer"
                  >
                    Muat Ulang Daftar Server
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Active Cross-Device Casting Remote Control Overlay */}
        {isRemoteCastingActive && activeCastRoom && (
          <div className="absolute inset-0 z-20 flex flex-col justify-between bg-[#111318]/95 p-5 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-11 h-11 rounded-2xl bg-[#004A77] text-[#C2E7FF] flex items-center justify-center shrink-0">
                  <Tv className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#A8C7FA]">
                    Sedang Ditransmisikan · {formatCastCode(activeCastRoom.code)}
                  </p>
                  <h3 className="font-display text-base sm:text-lg font-semibold text-[#E2E2E9] truncate">
                    {activeCastRoom.receiverName}
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setCastModalOpen(true)}
                  className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors cursor-pointer"
                >
                  Info Layar
                </button>
                <button
                  type="button"
                  onClick={handleDisconnectCastRoom}
                  className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-full bg-[#4A191F] text-[#FFB4AB] hover:bg-[#5E2129] transition-colors cursor-pointer"
                >
                  Hentikan Transmisi
                </button>
              </div>
            </div>

            <div className="my-auto py-4 flex flex-col items-center text-center gap-4">
              <div className="space-y-1 max-w-lg">
                <p className="text-sm sm:text-base font-semibold text-[#E2E2E9] line-clamp-1">
                  {title}
                </p>
                <p className="text-xs text-[#8E9099]">
                  {activeCastRoom.playback.status === 'playing'
                    ? 'Sedang diputar di layar tujuan'
                    : activeCastRoom.playback.status === 'loading'
                      ? 'Memuat stream di layar tujuan...'
                      : activeCastRoom.playback.status === 'error'
                        ? activeCastRoom.playback.errorMessage || 'Pemutaran gagal di layar tujuan'
                        : 'Dijeda di layar tujuan'}
                </p>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    sendCastCommand({
                      action: 'seek',
                      time: Math.max(0, (activeCastRoom.playback.currentTime || 0) - 15),
                    })
                  }
                  aria-label="Mundur 15 detik"
                  className="w-11 h-11 rounded-full bg-[#1D2026] border border-white/[0.1] text-[#E2E2E9] hover:bg-[#272B33] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    sendCastCommand({
                      action: activeCastRoom.playback.status === 'playing' ? 'pause' : 'play',
                    })
                  }
                  aria-label={activeCastRoom.playback.status === 'playing' ? 'Jeda di layar tujuan' : 'Putar di layar tujuan'}
                  className="w-14 h-14 rounded-full bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD] flex items-center justify-center transition-colors cursor-pointer"
                >
                  {activeCastRoom.playback.status === 'playing' ? (
                    <Pause className="w-6 h-6" aria-hidden="true" />
                  ) : (
                    <Play className="w-6 h-6 fill-current" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    sendCastCommand({
                      action: 'seek',
                      time: Math.min(
                        activeCastRoom.playback.duration || Number.MAX_SAFE_INTEGER,
                        (activeCastRoom.playback.currentTime || 0) + 15
                      ),
                    })
                  }
                  aria-label="Maju 15 detik"
                  className="w-11 h-11 rounded-full bg-[#1D2026] border border-white/[0.1] text-[#E2E2E9] hover:bg-[#272B33] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <RotateCw className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Remote Scrubber & Mute */}
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono tabular-nums text-[#E2E2E9] w-12">
                  {formatTime(activeCastRoom.playback.currentTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={activeCastRoom.playback.duration || 0}
                  step={1}
                  value={Math.min(
                    activeCastRoom.playback.currentTime,
                    activeCastRoom.playback.duration || 0
                  )}
                  onChange={(e) =>
                    sendCastCommand({ action: 'seek', time: Number(e.target.value) })
                  }
                  aria-label="Posisi pemutaran di layar tujuan"
                  className="flex-1 h-1.5 accent-[#A8C7FA] bg-white/25 rounded-full cursor-pointer"
                />
                <span className="text-xs font-mono tabular-nums text-[#C4C6D0] w-12 text-right">
                  {formatTime(activeCastRoom.playback.duration)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    sendCastCommand({
                      action: 'setMuted',
                      muted: !activeCastRoom.playback.muted,
                    })
                  }
                  aria-label={activeCastRoom.playback.muted ? 'Nyalakan suara layar tujuan' : 'Bisukan layar tujuan'}
                  className="w-9 h-9 rounded-full bg-[#1D2026] text-[#E2E2E9] hover:bg-[#272B33] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  {activeCastRoom.playback.muted ? (
                    <VolumeX className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Volume2 className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Netflix-style Next Episode Running Button (10 min before end & 1 min post-roll countdown) */}
        {isInNextEpisodeWindow && nextEpisode && onPlayNextEpisode && (
          <div className="absolute right-4 sm:right-6 bottom-24 sm:bottom-28 z-20 max-w-[300px] sm:max-w-[340px]">
            <div className="rounded-2xl bg-[#191C22]/92 backdrop-blur-md border border-white/[0.14] mui-elevation-3 p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[#A8C7FA] uppercase tracking-wider">
                    {autoNextCountdown !== null
                      ? `Episode berikutnya dalam ${formatTime(autoNextCountdown)}`
                      : `Episode Selanjutnya · Sisa ${formatTime(remainingSeconds)}`}
                  </p>
                  <p className="text-xs sm:text-sm font-semibold text-[#E2E2E9] truncate mt-0.5">
                    {nextEpisode.episodeTitle || nextEpisode.title}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAutoNextCountdown(null);
                    setNextDismissed(true);
                  }}
                  aria-label="Tutup saran episode berikutnya"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-[#8E9099] hover:text-[#E2E2E9] hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAutoNextCountdown(null);
                    if (!autoNextTriggeredRef.current) {
                      autoNextTriggeredRef.current = true;
                      onPlayNextEpisode();
                    }
                  }}
                  className="relative flex-1 overflow-hidden rounded-xl bg-[#272B33] hover:bg-[#32363F] border border-white/[0.12] px-4 py-2.5 text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer"
                >
                  {/* Animated running progress fill */}
                  <span
                    aria-hidden="true"
                    style={{ width: `${nextRunningProgressPct}%` }}
                    className="absolute inset-y-0 left-0 bg-[#A8C7FA]/35 transition-[width] duration-500 ease-linear"
                  />
                  <span className="relative z-10 inline-flex items-center justify-center gap-2 w-full">
                    <SkipForward className="w-4 h-4 fill-current text-[#A8C7FA]" aria-hidden="true" />
                    <span>Episode Berikutnya</span>
                  </span>
                </button>

                {autoNextCountdown !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      setAutoNextCountdown(null);
                      setNextDismissed(true);
                    }}
                    className="px-3 py-2.5 rounded-xl bg-[#1D2026] hover:bg-[#272B33] border border-white/[0.08] text-xs font-medium text-[#C4C6D0] transition-colors cursor-pointer shrink-0"
                  >
                    Batal
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Controls Bar */}
        {compatibility.supported && !playbackError && !isRemoteCastingActive && (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-4 pb-3 pt-10">
            {/* Progress Slider */}
            <div className="flex items-center gap-3 mb-2">
              <span className="text-xs font-mono tabular-nums text-[#E2E2E9] w-12">
                {formatTime(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={duration || 0}
                step={1}
                value={Math.min(currentTime, duration || 0)}
                onChange={handleSeek}
                aria-label="Posisi pemutaran"
                className="flex-1 h-1.5 accent-[#A8C7FA] bg-white/25 rounded-full cursor-pointer"
              />
              <span className="text-xs font-mono tabular-nums text-[#C4C6D0] w-12 text-right">
                {formatTime(duration)}
              </span>
            </div>

            {/* Bottom Controls Row */}
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Jeda' : 'Putar'}
                  className="w-9 h-9 rounded-full flex items-center justify-center bg-white/15 text-white hover:bg-white/25 transition-colors cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>

                {nextEpisode && onPlayNextEpisode && (
                  <button
                    type="button"
                    onClick={() => {
                      setAutoNextCountdown(null);
                      onPlayNextEpisode();
                    }}
                    title={`Episode Berikutnya: ${nextEpisode.episodeTitle || nextEpisode.title}`}
                    aria-label="Putar episode berikutnya"
                    className="w-9 h-9 rounded-full flex items-center justify-center text-[#E2E2E9] hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
                  >
                    <SkipForward className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Nyalakan suara' : 'Bisukan suara'}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#E2E2E9] hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>

                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChange}
                  aria-label="Volume"
                  className="hidden sm:block w-20 h-1 accent-[#A8C7FA] bg-white/25 rounded-full cursor-pointer"
                />

                <div className="hidden md:block pl-2 text-xs text-[#C4C6D0] truncate max-w-xs">
                  <span className="text-[#E2E2E9] font-medium">{title}</span>
                  {episodeTitle && (
                    <>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span>{episodeTitle}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleRateChange}
                  aria-label="Kecepatan putar"
                  className="px-2.5 h-9 rounded-full text-xs font-mono tabular-nums text-[#E2E2E9] hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
                >
                  {playbackRate}x
                </button>

                <button
                  type="button"
                  onClick={() => setCastModalOpen(true)}
                  aria-label="Transmisikan ke TV atau perangkat lain"
                  className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    isAnyCastActive || activeCastRoom
                      ? 'bg-[#004A77] text-[#C2E7FF]'
                      : 'text-[#E2E2E9] hover:text-white hover:bg-white/15'
                  }`}
                >
                  <Cast className="w-4 h-4" aria-hidden="true" />
                </button>

                {capabilities.pictureInPicture && (
                  <button
                    type="button"
                    onClick={togglePip}
                    aria-label="Picture in Picture"
                    className="w-9 h-9 rounded-full flex items-center justify-center text-[#E2E2E9] hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                )}

                {capabilities.fullscreen && (
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-[#E2E2E9] hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
                  >
                    {isFullscreen ? (
                      <Minimize className="w-4 h-4" />
                    ) : (
                      <Maximize className="w-4 h-4" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Server, Quality, Subtitle & Download Controls (Strictly Data-Driven) */}
      <div className="space-y-5 p-5 rounded-3xl bg-[#191C22] border border-white/[0.08] mui-elevation-1">
        {/* Download Action Row for Direct-File Streams */}
        {(() => {
          const downloadable = isStreamDownloadable(activeStream);
          const downloadUrl = downloadable
            ? buildStreamDownloadUrl(activeStream, title, episodeTitle)
            : '';
          return (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
              <div className="space-y-0.5 min-w-0">
                <p className="text-sm font-medium text-[#E2E2E9]">
                  Unduh Video ({activeStream.server}
                  {activeStream.quality ? ` · ${activeStream.quality}` : ''})
                </p>
                <p className="text-xs text-[#8E9099]">
                  {downloadable
                    ? `Format ${compatibility.formatLabel} mendukung unduhan langsung ke perangkat.`
                    : `Format ${compatibility.formatLabel} tidak mendukung unduhan file tunggal; pilih server MP4/MKV jika tersedia.`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setCastModalOpen(true)}
                  className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isAnyCastActive || activeCastRoom
                      ? 'bg-[#004A77] text-[#C2E7FF] border border-[#A8C7FA]/45'
                      : 'bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F]'
                  }`}
                >
                  <Cast className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {isRemoteCastingActive
                      ? `Cast · ${activeCastRoom?.receiverName}`
                      : activeCastRoom
                        ? `Menunggu · ${formatCastCode(activeCastRoom.code)}`
                        : 'Cast / Transmisi'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!downloadable}
                  onClick={() => {
                    if (!downloadable || !downloadUrl) return;
                    const anchor = document.createElement('a');
                    anchor.href = downloadUrl;
                    anchor.download = '';
                    anchor.rel = 'noopener';
                    document.body.appendChild(anchor);
                    anchor.click();
                    document.body.removeChild(anchor);
                    onDownloadStream?.({
                      server: activeStream.server,
                      quality: activeStream.quality,
                      format: compatibility.formatLabel,
                      downloadUrl,
                    });
                  }}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-full bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Unduh File</span>
                </button>
              </div>
            </div>
          );
        })()}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Server Selection */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-medium text-[#8E9099]">
            Server Tersedia ({streams.length})
          </h3>
          <div className="flex flex-wrap gap-2">
            {streams.map((stream, idx) => {
              const comp = classifyStreamCompatibility(stream, capabilities);
              const active = idx === selectedIndex;
              return (
                <button
                  key={`${stream.server}-${idx}`}
                  type="button"
                  onClick={() => selectServerManually(idx)}
                  className={`px-3.5 py-2 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#A8C7FA] text-[#062E6F] font-semibold'
                      : 'bg-[#272B33] text-[#C4C6D0] hover:bg-[#32363F] hover:text-[#E2E2E9]'
                  }`}
                >
                  {stream.server}
                  {stream.quality ? ` · ${stream.quality}` : ''}
                  {!comp.supported ? ' (Tidak didukung)' : ''}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quality Selection — Shown ONLY if provider actually returns quality values */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-medium text-[#8E9099]">Kualitas</h3>
          {availableQualities.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {availableQualities.map((q) => {
                const active = q.idx === selectedIndex;
                return (
                  <button
                    key={`${q.quality}-${q.idx}`}
                    type="button"
                    onClick={() => selectServerManually(q.idx)}
                    className={`px-3.5 py-2 text-xs font-mono tabular-nums rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#004A77] text-[#C2E7FF] font-semibold'
                        : 'bg-[#272B33] text-[#C4C6D0] hover:bg-[#32363F] hover:text-[#E2E2E9]'
                    }`}
                  >
                    {q.quality}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-[#8E9099]">
              Provider tidak menyertakan daftar kualitas terpisah untuk stream ini.
            </p>
          )}
        </div>

        {/* Subtitle Selection — Shown ONLY if provider actually returns subtitles */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-medium text-[#8E9099] flex items-center gap-1.5">
            <Subtitles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Subtitle</span>
          </h3>
          {activeStream.subtitles && activeStream.subtitles.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedSubtitleIdx(-1)}
                className={`px-3.5 py-2 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedSubtitleIdx === -1
                    ? 'bg-[#004A77] text-[#C2E7FF]'
                    : 'bg-[#272B33] text-[#C4C6D0] hover:bg-[#32363F] hover:text-[#E2E2E9]'
                }`}
              >
                Nonaktif
              </button>
              {activeStream.subtitles.map((sub, idx) => (
                <button
                  key={`${sub.uri}-${idx}`}
                  type="button"
                  onClick={() => setSelectedSubtitleIdx(idx)}
                  className={`px-3.5 py-2 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedSubtitleIdx === idx
                      ? 'bg-[#004A77] text-[#C2E7FF]'
                      : 'bg-[#272B33] text-[#C4C6D0] hover:bg-[#32363F] hover:text-[#E2E2E9]'
                  }`}
                >
                  {sub.title}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#8E9099]">
              Subtitle tidak tersedia pada server stream ini.
            </p>
          )}
        </div>
        </div>
      </div>

      {/* Cast / Transmisi Modal */}
      <CastModal
        open={castModalOpen}
        onClose={() => setCastModalOpen(false)}
        title={title}
        episodeTitle={episodeTitle}
        streamUrl={activeStream.link}
        serverName={activeStream.server}
        quality={activeStream.quality}
        nativeCapabilities={nativeCastCapabilities}
        nativeRemoteState={nativeRemoteState}
        activeRoom={activeCastRoom}
        castError={castError}
        connectingRoom={connectingCastRoom}
        onPromptNativeRemote={handlePromptNativeRemote}
        onPromptAirPlay={handlePromptAirPlay}
        onCreateCastRoom={handleCreateCastRoom}
        onJoinCastRoom={handleJoinCastRoom}
        onDisconnectRoom={handleDisconnectCastRoom}
      />
    </div>
  );
}
