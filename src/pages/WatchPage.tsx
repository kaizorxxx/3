import React, { useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw, SkipForward } from 'lucide-react';
import { VideoPlayer } from '../components/player/VideoPlayer';
import { EmptyState, ErrorState } from '../components/states/StateViews';
import { AdapterError, providerAdapter } from '../services/providerAdapter';
import type { PlayerPreferences, SafeStream, WatchQueueItem } from '../types/valora';

interface WatchPageProps {
  provider: string;
  contentLink: string;
  playLink: string;
  type: 'movie' | 'series';
  title: string;
  episodeTitle?: string;
  image?: string;
  resumeAt?: number;
  episodeQueue?: WatchQueueItem[];
  currentEpisodeIndex?: number;
  preferences: PlayerPreferences;
  onPlayNextEpisode?: (
    nextItem: WatchQueueItem,
    nextIndex: number,
    queue: WatchQueueItem[]
  ) => void;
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
  episodeQueue,
  currentEpisodeIndex,
  preferences,
  onPlayNextEpisode,
  onSaveProgress,
  onSaveDownload,
  onBackToDetail,
}: WatchPageProps) {
  const [streams, setStreams] = useState<SafeStream[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // Fallback queue hydration when resuming a series from Continue Watching without episodeQueue
  const [hydratedQueue, setHydratedQueue] = useState<WatchQueueItem[] | undefined>(episodeQueue);
  const [hydratedIndex, setHydratedIndex] = useState<number | undefined>(currentEpisodeIndex);

  useEffect(() => {
    setHydratedQueue(episodeQueue);
    setHydratedIndex(currentEpisodeIndex);
  }, [episodeQueue, currentEpisodeIndex, playLink]);

  useEffect(() => {
    if (episodeQueue && episodeQueue.length > 0) return;
    if (type !== 'series' || !contentLink) return;

    const controller = new AbortController();

    (async () => {
      try {
        const metaRes = await providerAdapter.getMeta({
          provider,
          link: contentLink,
          signal: controller.signal,
        });
        const linkList = metaRes.meta.linkList || [];

        // 1. Check directLinks across season groups first
        for (const group of linkList) {
          const direct = group.directLinks || [];
          const matchIdx = direct.findIndex((d) => d.link === playLink);
          if (matchIdx >= 0 && direct.length > 1) {
            const queue: WatchQueueItem[] = direct.map((d) => ({
              playLink: d.link,
              title,
              episodeTitle: d.title,
              type: 'series',
            }));
            if (!controller.signal.aborted) {
              setHydratedQueue(queue);
              setHydratedIndex(matchIdx);
            }
            return;
          }
        }

        // 2. Check dynamic episodesLink groups (bounded to first 4 seasons to stay lightweight)
        for (const group of linkList.slice(0, 4)) {
          if (!group.episodesLink || controller.signal.aborted) continue;
          try {
            const epRes = await providerAdapter.getEpisodes({
              provider,
              url: group.episodesLink,
              contentLink,
              signal: controller.signal,
            });
            const matchIdx = epRes.episodes.findIndex((ep) => ep.link === playLink);
            if (matchIdx >= 0 && epRes.episodes.length > 1) {
              const queue: WatchQueueItem[] = epRes.episodes.map((ep) => ({
                playLink: ep.link,
                title,
                episodeTitle: ep.title,
                type: 'series',
              }));
              if (!controller.signal.aborted) {
                setHydratedQueue(queue);
                setHydratedIndex(matchIdx);
              }
              return;
            }
          } catch {
            // Ignore individual season fetch failures during background hydration
          }
        }
      } catch {
        // Non-fatal; playback continues without next-episode queue
      }
    })();

    return () => controller.abort();
  }, [episodeQueue, type, provider, contentLink, playLink, title]);

  const activeQueue = episodeQueue ?? hydratedQueue;
  const activeIndex =
    typeof currentEpisodeIndex === 'number'
      ? currentEpisodeIndex
      : typeof hydratedIndex === 'number'
        ? hydratedIndex
        : activeQueue
          ? activeQueue.findIndex((item) => item.playLink === playLink)
          : -1;

  const nextEpisode =
    activeQueue && activeIndex >= 0 && activeIndex + 1 < activeQueue.length
      ? activeQueue[activeIndex + 1]
      : undefined;

  const handleTriggerNextEpisode =
    nextEpisode && activeQueue && onPlayNextEpisode
      ? () => onPlayNextEpisode(nextEpisode, activeIndex + 1, activeQueue)
      : undefined;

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

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#E2E2E9]">
            {title}
          </h1>
          {episodeTitle && (
            <p className="text-sm text-[#C4C6D0]">{episodeTitle}</p>
          )}
        </div>

        {nextEpisode && handleTriggerNextEpisode && (
          <button
            type="button"
            onClick={handleTriggerNextEpisode}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] border border-white/[0.08] transition-colors cursor-pointer shrink-0"
          >
            <SkipForward className="w-3.5 h-3.5 text-[#A8C7FA]" aria-hidden="true" />
            <span className="truncate max-w-[200px]">
              Berikutnya: {nextEpisode.episodeTitle || nextEpisode.title}
            </span>
          </button>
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
          nextEpisode={
            nextEpisode
              ? {
                  title: nextEpisode.title,
                  episodeTitle: nextEpisode.episodeTitle,
                }
              : undefined
          }
          onPlayNextEpisode={handleTriggerNextEpisode}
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
