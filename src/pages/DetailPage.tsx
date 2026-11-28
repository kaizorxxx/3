import React, { useEffect, useState } from 'react';
import { ArrowLeft, Bookmark, BookmarkCheck, Film, Play, RefreshCw } from 'lucide-react';
import { DetailSkeleton, EmptyState, ErrorState } from '../components/states/StateViews';
import { AdapterError, providerAdapter } from '../services/providerAdapter';
import type {
  AppRoute,
  ContentLink,
  EpisodeLink,
  Info,
} from '../types/valora';

interface DetailPageProps {
  provider: string;
  link: string;
  fallbackTitle?: string;
  fallbackImage?: string;
  inWatchlist: boolean;
  onToggleWatchlist: (payload: {
    provider: string;
    link: string;
    title: string;
    image: string;
    type?: string;
  }) => void;
  onNavigate: (route: AppRoute) => void;
  onBack: () => void;
}

export function DetailPage({
  provider,
  link,
  fallbackTitle,
  fallbackImage,
  inWatchlist,
  onToggleWatchlist,
  onNavigate,
  onBack,
}: DetailPageProps) {
  const [meta, setMeta] = useState<Info | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [autoRefreshCount, setAutoRefreshCount] = useState(0);
  const [retryNonce, setRetryNonce] = useState(0);
  const [posterError, setPosterError] = useState(false);

  const [selectedLinkIdx, setSelectedLinkIdx] = useState(0);
  const [episodesByUrl, setEpisodesByUrl] = useState<Record<string, EpisodeLink[]>>({});
  const [episodesLoadingUrl, setEpisodesLoadingUrl] = useState<string | null>(null);
  const [episodesError, setEpisodesError] = useState<string | null>(null);

  useEffect(() => {
    setAutoRefreshCount(0);
  }, [provider, link]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setErrorCode(null);
    setPosterError(false);
    setSelectedLinkIdx(0);
    setEpisodesByUrl({});
    setEpisodesError(null);

    providerAdapter
      .getMeta({ provider, link, signal: controller.signal })
      .then((res) => {
        setMeta(res.meta);
        setErrorCode(null);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof AdapterError) {
          setError(err.message);
          setErrorCode(err.code);
        } else {
          setError('Gagal memuat metadata konten dari provider.');
          setErrorCode('UNKNOWN');
        }
        setMeta(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [provider, link, retryNonce]);

  useEffect(() => {
    if (loading || errorCode !== 'CONTENT_PENDING_MODERATION' || autoRefreshCount >= 4) {
      return;
    }
    const timer = window.setTimeout(() => {
      setAutoRefreshCount((c) => c + 1);
      setRetryNonce((n) => n + 1);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [loading, errorCode, autoRefreshCount]);

  const linkList: ContentLink[] = meta?.linkList || [];
  const activeGroup = linkList[selectedLinkIdx];

  // Fetch episodes automatically when selected season/group has episodesLink (FR-05)
  useEffect(() => {
    const epUrl = activeGroup?.episodesLink;
    if (!epUrl || episodesByUrl[epUrl]) {
      setEpisodesError(null);
      return;
    }

    const controller = new AbortController();
    setEpisodesLoadingUrl(epUrl);
    setEpisodesError(null);

    providerAdapter
      .getEpisodes({ provider, url: epUrl, contentLink: link, signal: controller.signal })
      .then((res) => {
        setEpisodesByUrl((prev) => ({ ...prev, [epUrl]: res.episodes }));
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setEpisodesError(
          err instanceof AdapterError
            ? err.message
            : 'Gagal memuat daftar episode untuk season ini.'
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setEpisodesLoadingUrl(null);
        }
      });

    return () => controller.abort();
  }, [activeGroup?.episodesLink, provider, link, episodesByUrl]);

  const handlePlay = (playLink: string, episodeTitle?: string, explicitType?: string) => {
    const resolvedType: 'movie' | 'series' =
      explicitType === 'series' ||
      meta?.type?.toLowerCase().includes('series') ||
      Boolean(episodeTitle)
        ? 'series'
        : 'movie';

    onNavigate({
      view: 'watch',
      provider,
      contentLink: link,
      playLink,
      type: resolvedType,
      title: meta?.title || fallbackTitle || 'Konten',
      episodeTitle,
      image: meta?.poster || meta?.image || fallbackImage || '',
    });
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#C4C6D0] hover:text-[#E2E2E9] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Kembali</span>
        </button>
        <DetailSkeleton />
      </div>
    );
  }

  if (error || !meta) {
    const isPending = errorCode === 'CONTENT_PENDING_MODERATION';
    const isBlocked = errorCode === 'CONTENT_BLOCKED';
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#C4C6D0] hover:text-[#E2E2E9] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Kembali</span>
        </button>
        {isPending ? (
          <EmptyState
            title="Memverifikasi keamanan konten di latar belakang"
            description={
              error ||
              'Metadata dan artwork konten ini sedang diperiksa secara asinkron. Halaman akan diperbarui otomatis.'
            }
            actionLabel="Muat ulang sekarang"
            onAction={() => {
              setAutoRefreshCount(0);
              setRetryNonce((n) => n + 1);
            }}
          />
        ) : isBlocked ? (
          <EmptyState
            title="Konten tidak tersedia"
            description={
              error ||
              'Konten ini diblokir karena tidak memenuhi kebijakan keamanan konten.'
            }
            actionLabel="Kembali"
            onAction={onBack}
          />
        ) : (
          <ErrorState
            title="Detail konten tidak dapat dimuat"
            message={error || 'Provider tidak mengembalikan detail konten.'}
            onRetry={() => setRetryNonce((n) => n + 1)}
          />
        )}
      </div>
    );
  }

  const displayTitle = meta.title || fallbackTitle || 'Tanpa Judul';
  const posterUrl = meta.poster || meta.image || fallbackImage || '';
  const metadataParts: string[] = [];
  if (meta.type) metadataParts.push(meta.type);
  if (meta.rating) metadataParts.push(`Rating ${meta.rating}`);
  if (meta.imdbId) metadataParts.push(`IMDb ${meta.imdbId}`);
  metadataParts.push(`Provider ${provider}`);

  const activeEpisodes = activeGroup?.episodesLink
    ? episodesByUrl[activeGroup.episodesLink] || []
    : [];

  // Primary direct play target if immediately available
  const firstDirectLink = linkList[0]?.directLinks?.[0];

  return (
    <div className="space-y-10">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-medium text-[#C4C6D0] hover:text-[#E2E2E9] transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" aria-hidden="true" />
        <span>Kembali</span>
      </button>

      {/* Main Metadata Section */}
      <section className="grid grid-cols-1 md:grid-cols-[260px_1fr] gap-8 items-start">
        <div className="aspect-[2/3] w-full max-w-[260px] rounded-2xl overflow-hidden bg-[#1D2026] border border-white/[0.08] mui-elevation-2">
          {posterUrl && !posterError ? (
            <img
              src={posterUrl}
              alt={displayTitle}
              referrerPolicy="no-referrer"
              onError={() => setPosterError(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#272B33] to-[#191C22]">
              <Film className="w-8 h-8 text-[#8E9099] mb-3" aria-hidden="true" />
              <span className="text-xs text-[#C4C6D0]">{displayTitle}</span>
            </div>
          )}
        </div>

        <div className="space-y-5 min-w-0">
          <div className="space-y-2.5">
            <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#E2E2E9] [text-wrap:balance]">
              {displayTitle}
            </h1>

            {/* Clean Unboxed Metadata Line (Zero-Pill Discipline) */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-[#8E9099]">
              {metadataParts.map((part, idx) => (
                <React.Fragment key={part}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <span className="capitalize">{part}</span>
                </React.Fragment>
              ))}
            </div>
          </div>

          {meta.tags && meta.tags.length > 0 && (
            <p className="text-sm text-[#C4C6D0]">
              <span className="text-[#8E9099] mr-2">Genre:</span>
              {meta.tags.join(' · ')}
            </p>
          )}

          {meta.synopsis && (
            <p className="text-sm sm:text-base text-[#C4C6D0] leading-relaxed max-w-3xl">
              {meta.synopsis}
            </p>
          )}

          {meta.cast && meta.cast.length > 0 && (
            <p className="text-sm text-[#8E9099] max-w-3xl leading-relaxed">
              <span className="text-[#C4C6D0] mr-2">Pemeran:</span>
              {meta.cast.join(', ')}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            {firstDirectLink && (
              <button
                type="button"
                onClick={() => handlePlay(firstDirectLink.link, firstDirectLink.title, firstDirectLink.type)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-full bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD] transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                <span>Putar Sekarang</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onToggleWatchlist({
                  provider,
                  link,
                  title: displayTitle,
                  image: posterUrl,
                  type: meta.type,
                })
              }
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors cursor-pointer"
            >
              {inWatchlist ? (
                <>
                  <BookmarkCheck className="w-4 h-4 text-[#A8C7FA]" aria-hidden="true" />
                  <span>Tersimpan di Daftar Saya</span>
                </>
              ) : (
                <>
                  <Bookmark className="w-4 h-4" aria-hidden="true" />
                  <span>Simpan ke Daftar Saya</span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Sources / Seasons & Episodes Section */}
      <section className="space-y-5 pt-6 border-t border-white/[0.08]">
        <h2 className="font-display text-lg font-semibold text-[#E2E2E9]">
          Sumber & Daftar Episode
        </h2>

        {linkList.length === 0 ? (
          <EmptyState
            title="Belum ada sumber pemutaran"
            description="Provider tidak mengembalikan linkList untuk konten ini."
          />
        ) : (
          <div className="space-y-6">
            {/* Season / Source Group Tabs */}
            <div className="flex flex-wrap gap-2">
              {linkList.map((group, idx) => {
                const active = idx === selectedLinkIdx;
                return (
                  <button
                    key={`${group.title}-${idx}`}
                    type="button"
                    onClick={() => setSelectedLinkIdx(idx)}
                    className={`px-4 py-2 text-sm font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#004A77] text-[#C2E7FF]'
                        : 'bg-[#1D2026] text-[#C4C6D0] border border-[#44474F]/70 hover:text-[#E2E2E9] hover:bg-[#272B33]'
                    }`}
                  >
                    {group.title}
                    {group.quality ? ` · ${group.quality}` : ''}
                  </button>
                );
              })}
            </div>

            {/* Direct Links inside Selected Group */}
            {activeGroup?.directLinks && activeGroup.directLinks.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {activeGroup.directLinks.map((dl, idx) => (
                  <button
                    key={`${dl.link}-${idx}`}
                    type="button"
                    onClick={() => handlePlay(dl.link, dl.title, dl.type)}
                    className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-[#191C22] border border-white/[0.08] mui-elevation-1 hover:bg-[#272B33] text-left transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#E2E2E9] truncate">{dl.title}</p>
                      {dl.description && (
                        <p className="text-xs text-[#8E9099] mt-1 line-clamp-2">
                          {dl.description}
                        </p>
                      )}
                    </div>
                    <Play className="w-4 h-4 text-[#A8C7FA] shrink-0" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}

            {/* Dynamic Episodes via getEpisodes when episodesLink is present */}
            {activeGroup?.episodesLink && (
              <div className="space-y-3">
                {episodesLoadingUrl === activeGroup.episodesLink ? (
                  <div className="flex items-center gap-2.5 text-sm text-[#C4C6D0] py-6">
                    <RefreshCw className="w-4 h-4 animate-spin text-[#A8C7FA]" aria-hidden="true" />
                    <span>Memuat daftar episode...</span>
                  </div>
                ) : episodesError ? (
                  <ErrorState
                    title="Episode gagal dimuat"
                    message={episodesError}
                    onRetry={() => {
                      const epUrl = activeGroup.episodesLink!;
                      setEpisodesByUrl((prev) => {
                        const next = { ...prev };
                        delete next[epUrl];
                        return next;
                      });
                    }}
                  />
                ) : activeEpisodes.length === 0 ? (
                  <EmptyState
                    title="Daftar episode kosong"
                    description="Provider tidak mengembalikan episode untuk season ini."
                  />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {activeEpisodes.map((ep, idx) => (
                      <button
                        key={`${ep.link}-${idx}`}
                        type="button"
                        onClick={() => handlePlay(ep.link, ep.title, 'series')}
                        className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-[#191C22] border border-white/[0.08] mui-elevation-1 hover:bg-[#272B33] text-left transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#E2E2E9] truncate">{ep.title}</p>
                          {ep.description && (
                            <p className="text-xs text-[#8E9099] mt-1 line-clamp-2">
                              {ep.description}
                            </p>
                          )}
                        </div>
                        <Play className="w-4 h-4 text-[#A8C7FA] shrink-0" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
