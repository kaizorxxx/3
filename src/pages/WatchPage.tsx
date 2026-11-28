import React, { useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { VideoPlayer } from '../components/player/VideoPlayer';
import { EmptyState, ErrorState } from '../components/states/StateViews';
import { AdapterError, providerAdapter } from '../services/providerAdapter';
import type { PlayerPreferences, SafeStream } from '../types/valora';

interface WatchPageProps {
  provider: string;
  contentLink: string;
  playLink: string;
  type: 'movie' | 'series';
  title: string;
  episodeTitle?: string;
  image?: string;
  resumeAt?: number;
  preferences: PlayerPreferences;
  onSaveProgress: (entry: {
    provider: string;
    contentLink: string;
    playLink: string;
    title: string;
    episodeTitle?: string;
    image: string;
    type: 'movie' | 'series';
    positionSeconds: number;
    durationSeconds: number;
  }) => void;
  onSaveDownload: (entry: {
    provider: string;
    contentLink: string;
    playLink: string;
    title: string;
    episodeTitle?: string;
    image: string;
    type: 'movie' | 'series';
    server: string;
    quality?: string;
    format: string;
    downloadUrl: string;
  }) => void;
  onBackToDetail: () => void;
}

export function WatchPage({
  provider,
  contentLink,
  playLink,
  type,
  title,
  episodeTitle,
  image = '',
  resumeAt = 0,
  preferences,
  onSaveProgress,
  onSaveDownload,
  onBackToDetail,
}: WatchPageProps) {
  const [streams, setStreams] = useState<SafeStream[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setErrorCode(null);

    providerAdapter
      .getStreams({
        provider,
        link: playLink,
        contentLink,
        type,
        signal: controller.signal,
      })
      .then((res) => {
        setStreams(res.streams);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof AdapterError) {
          setError(err.message);
          setErrorCode(err.code);
        } else {
          setError('Gagal mengambil sumber stream dari provider.');
          setErrorCode('UNKNOWN');
        }
        setStreams([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [provider, playLink, contentLink, type, retryNonce]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBackToDetail}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#C4C6D0] hover:text-[#E2E2E9] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Kembali ke Detail</span>
        </button>

        <p className="text-xs text-[#8E9099]">
          Provider {provider}
          <span className="mx-2" aria-hidden="true">·</span>
          <span className="capitalize">{type}</span>
        </p>
      </div>

      <div className="space-y-1">
        <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#E2E2E9]">
          {title}
        </h1>
        {episodeTitle && (
          <p className="text-sm text-[#C4C6D0]">{episodeTitle}</p>
        )}
      </div>

      {loading ? (
        <div className="w-full aspect-video rounded-3xl bg-[#191C22] border border-white/[0.08] mui-elevation-1 flex flex-col items-center justify-center gap-3 text-sm text-[#C4C6D0]">
          <RefreshCw className="w-5 h-5 animate-spin text-[#A8C7FA]" aria-hidden="true" />
          <span>Mengambil pilihan server stream dari provider...</span>
        </div>
      ) : error ? (
        errorCode === 'CONTENT_BLOCKED' || errorCode === 'CONTENT_NOT_APPROVED' ? (
          <EmptyState
            title="Pemutaran tidak tersedia"
            description={error}
            actionLabel="Kembali"
            onAction={onBackToDetail}
          />
        ) : (
          <ErrorState
            title="Stream gagal dimuat"
            message={error}
            onRetry={() => setRetryNonce((n) => n + 1)}
          />
        )
      ) : streams.length === 0 ? (
        <EmptyState
          title="Tidak ada stream tersedia"
          description="Provider tidak mengembalikan sumber pemutaran untuk judul atau episode ini."
          actionLabel="Muat Ulang Stream"
          onAction={() => setRetryNonce((n) => n + 1)}
        />
      ) : (
        <VideoPlayer
          streams={streams}
          title={title}
          episodeTitle={episodeTitle}
          image={image}
          initialResumeSeconds={resumeAt}
          preferences={preferences}
          onRetryStreams={() => setRetryNonce((n) => n + 1)}
          onDownloadStream={(dl) => {
            onSaveDownload({
              provider,
              contentLink,
              playLink,
              title,
              episodeTitle,
              image,
              type,
              server: dl.server,
              quality: dl.quality,
              format: dl.format,
              downloadUrl: dl.downloadUrl,
            });
          }}
          onPlaybackProgress={(positionSeconds, durationSeconds) => {
            onSaveProgress({
              provider,
              contentLink,
              playLink,
              title,
              episodeTitle,
              image,
              type,
              positionSeconds,
              durationSeconds,
            });
          }}
        />
      )}
    </div>
  );
}
