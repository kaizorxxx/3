import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Play, Trash2, X } from 'lucide-react';
import { GenreCategorySection } from '../components/catalog/GenreCategorySection';
import { MoviePosterCard } from '../components/catalog/MoviePosterCard';
import { TrendingCarousel } from '../components/catalog/TrendingCarousel';
import {
  EmptyState,
  ErrorState,
  PosterGridSkeleton,
  ProviderSetupNotice,
} from '../components/states/StateViews';
import { AdapterError, providerAdapter } from '../services/providerAdapter';
import { formatTime } from '../services/playback';
import type {
  AppRoute,
  CatalogItem,
  ContinueWatchingItem,
  Post,
  ProviderSummary,
  RuntimeStatus,
} from '../types/valora';

interface HomePageProps {
  runtimeStatus: RuntimeStatus | null;
  providers: ProviderSummary[];
  activeProviderId: string;
  onSelectProvider: (providerId: string) => void;
  onRefreshRuntime: () => void;
  refreshingRuntime: boolean;
  continueWatching: ContinueWatchingItem[];
  onRemoveContinue: (id: string) => void;
  onNavigate: (route: AppRoute) => void;
}

export function HomePage({
  runtimeStatus,
  providers,
  activeProviderId,
  onRefreshRuntime,
  refreshingRuntime,
  continueWatching,
  onRemoveContinue,
  onNavigate,
}: HomePageProps) {
  const [selectedFilter, setSelectedFilter] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [catalogDefs, setCatalogDefs] = useState<CatalogItem[]>([]);
  const [genres, setGenres] = useState<CatalogItem[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [pendingModerationCount, setPendingModerationCount] = useState(0);
  const [autoRefreshCount, setAutoRefreshCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  // Trending Now horizontal carousel state (from /api/trending for active provider)
  const [trendingPosts, setTrendingPosts] = useState<Post[]>([]);
  const [trendingFilter, setTrendingFilter] = useState<string | undefined>(undefined);
  const [trendingLabel, setTrendingLabel] = useState<string | undefined>(undefined);
  const [trendingLoading, setTrendingLoading] = useState(false);
  const [trendingError, setTrendingError] = useState<string | null>(null);
  const [trendingPendingCount, setTrendingPendingCount] = useState(0);
  const [trendingAutoRefresh, setTrendingAutoRefresh] = useState(0);
  const [trendingRetry, setTrendingRetry] = useState(0);
  const catalogSectionRef = useRef<HTMLDivElement>(null);

  const isReady = Boolean(runtimeStatus?.providersReady && providers.length > 0);

  useEffect(() => {
    setSelectedFilter(undefined);
    setPage(1);
    setAutoRefreshCount(0);
    setTrendingAutoRefresh(0);
    setTrendingFilter(undefined);
    setTrendingLabel(undefined);
  }, [activeProviderId]);

  useEffect(() => {
    setAutoRefreshCount(0);
  }, [selectedFilter, page]);

  useEffect(() => {
    if (!isReady || !activeProviderId) {
      setPosts([]);
      setPendingModerationCount(0);
      setCatalogDefs([]);
      setGenres([]);
      setError(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    providerAdapter
      .getCatalog({
        provider: activeProviderId,
        filter: selectedFilter,
        page,
        limit: 24,
        signal: controller.signal,
      })
      .then((res) => {
        setCatalogDefs(res.catalog);
        setGenres(res.genres);
        setPosts(res.posts);
        setPendingModerationCount(res.moderation?.pendingCount ?? 0);
        if (selectedFilter === undefined && res.filter !== undefined) {
          setSelectedFilter(res.filter);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg =
          err instanceof AdapterError
            ? err.message
            : 'Gagal memuat katalog dari provider.';
        setError(msg);
        setPosts([]);
        setPendingModerationCount(0);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [isReady, activeProviderId, selectedFilter, page, retryCount]);

  // Non-blocking background refresh when new items are being verified by the worker
  useEffect(() => {
    if (loading || error || pendingModerationCount <= 0 || autoRefreshCount >= 4) {
      return;
    }
    const timer = window.setTimeout(() => {
      setAutoRefreshCount((c) => c + 1);
      setRetryCount((c) => c + 1);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [loading, error, pendingModerationCount, autoRefreshCount]);

  // Fetch moderated Trending Now titles for the selected provider
  useEffect(() => {
    if (!isReady || !activeProviderId) {
      setTrendingPosts([]);
      setTrendingPendingCount(0);
      setTrendingError(null);
      return;
    }

    const controller = new AbortController();
    setTrendingLoading(true);
    setTrendingError(null);

    providerAdapter
      .getTrending({
        provider: activeProviderId,
        page: 1,
        limit: 14,
        signal: controller.signal,
      })
      .then((res) => {
        setTrendingPosts(res.posts);
        setTrendingFilter(res.filter);
        setTrendingLabel(res.filterLabel);
        setTrendingPendingCount(res.moderation?.pendingCount ?? 0);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setTrendingError(
          err instanceof AdapterError
            ? err.message
            : 'Gagal memuat daftar Trending Now dari provider.'
        );
        setTrendingPosts([]);
        setTrendingPendingCount(0);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setTrendingLoading(false);
        }
      });

    return () => controller.abort();
  }, [isReady, activeProviderId, trendingRetry]);

  useEffect(() => {
    if (
      trendingLoading ||
      trendingError ||
      trendingPendingCount <= 0 ||
      trendingAutoRefresh >= 4
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      setTrendingAutoRefresh((c) => c + 1);
      setTrendingRetry((c) => c + 1);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [trendingLoading, trendingError, trendingPendingCount, trendingAutoRefresh]);

  const handleOpenPost = useCallback(
    (post: Post) => {
      onNavigate({
        view: 'detail',
        provider: post.provider || activeProviderId,
        link: post.link,
        title: post.title,
        image: post.image,
      });
    },
    [activeProviderId, onNavigate]
  );

  const defaultFilter = catalogDefs[0]?.filter ?? '';
  const activeGenre = genres.find((g) => g.filter === selectedFilter);
  const featuredPost =
    page === 1 && (selectedFilter === undefined || selectedFilter === defaultFilter)
      ? posts[0]
      : undefined;
  const gridPosts = featuredPost ? posts.slice(1) : posts;
  const activeProviderName =
    providers.find((p) => p.id === activeProviderId)?.name || activeProviderId;

  const handleSelectGenre = useCallback(
    (genre: CatalogItem) => {
      if (selectedFilter === genre.filter) {
        setSelectedFilter(defaultFilter);
        setPage(1);
        return;
      }
      setSelectedFilter(genre.filter);
      setPage(1);
      window.requestAnimationFrame(() => {
        catalogSectionRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      });
    },
    [selectedFilter, defaultFilter]
  );

  return (
    <div className="space-y-10">
      {/* Continue Watching Section (Local Browser History) */}
      {continueWatching.length > 0 && (
        <section aria-labelledby="continue-watching-heading" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2
              id="continue-watching-heading"
              className="font-display text-lg font-semibold tracking-tight text-[#E2E2E9]"
            >
              Lanjutkan Menonton
            </h2>
            <button
              type="button"
              onClick={() => onNavigate({ view: 'mylist' })}
              className="text-xs font-medium text-[#A8C7FA] hover:text-[#D3E3FD] transition-colors inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Lihat semua</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {continueWatching.slice(0, 4).map((item) => {
              const pct =
                item.durationSeconds > 0
                  ? Math.min(100, Math.round((item.positionSeconds / item.durationSeconds) * 100))
                  : 0;
              return (
                <div
                  key={item.id}
                  className="group relative rounded-2xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 overflow-hidden flex items-stretch transition-colors hover:bg-[#1D2026]"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate({
                        view: 'watch',
                        provider: item.provider,
                        contentLink: item.contentLink,
                        playLink: item.playLink,
                        type: item.type,
                        title: item.title,
                        episodeTitle: item.episodeTitle,
                        image: item.image,
                        resumeAt: item.positionSeconds,
                      })
                    }
                    className="flex-1 flex items-center gap-3.5 p-3 text-left transition-colors cursor-pointer min-w-0"
                  >
                    <div className="w-14 h-20 rounded-xl bg-[#272B33] overflow-hidden shrink-0 flex items-center justify-center">
                      {item.image ? (
                        <img
                          src={item.image}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Play className="w-4 h-4 text-[#8E9099]" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-sm font-medium text-[#E2E2E9] truncate">{item.title}</p>
                      {item.episodeTitle && (
                        <p className="text-xs text-[#C4C6D0] truncate">{item.episodeTitle}</p>
                      )}
                      <p className="text-xs font-mono tabular-nums text-[#8E9099]">
                        {formatTime(item.positionSeconds)} / {formatTime(item.durationSeconds)}
                      </p>
                      <div className="h-1 w-full bg-[#32363F] rounded-full overflow-hidden mt-1.5">
                        <div
                          className="h-full bg-[#A8C7FA] rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveContinue(item.id)}
                    aria-label={`Hapus ${item.title} dari riwayat`}
                    className="px-3 text-[#8E9099] hover:text-[#FFB4AB] hover:bg-white/[0.04] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Provider Runtime Gate — Honest Empty State When Providers Repo Is Not Mounted */}
      {!isReady ? (
        <ProviderSetupNotice
          runtimeStatus={runtimeStatus}
          onRefresh={onRefreshRuntime}
          refreshing={refreshingRuntime}
        />
      ) : (
        <>
          {/* Trending Now Horizontal Carousel */}
          <TrendingCarousel
            posts={trendingPosts}
            providerName={activeProviderName}
            sectionLabel={trendingLabel}
            loading={trendingLoading}
            error={trendingError}
            pendingModerationCount={trendingPendingCount}
            onSelectPost={handleOpenPost}
            onRetry={() => {
              setTrendingAutoRefresh(0);
              setTrendingRetry((c) => c + 1);
            }}
            onViewAll={() =>
              onNavigate({
                view: 'catalog',
                filter: trendingFilter,
                label: trendingLabel || 'Trending Now',
              })
            }
          />

          {/* Genre Categories Section (Dynamically from moderated provider genres) */}
          <GenreCategorySection
            key={activeProviderId}
            genres={genres}
            providerName={activeProviderName}
            activeFilter={selectedFilter}
            loading={loading}
            onSelectGenre={handleSelectGenre}
            onViewAllCatalog={() =>
              onNavigate({
                view: 'catalog',
                filter: activeGenre?.filter,
                label: activeGenre?.title,
              })
            }
          />

          {/* Dynamic Catalog Tabs from Provider catalog.ts */}
          <div ref={catalogSectionRef} className="space-y-4 scroll-mt-6">
            {catalogDefs.length > 0 && (
              <div
                role="tablist"
                aria-label="Kategori katalog"
                className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
              >
                {catalogDefs.map((cat) => {
                  const active = selectedFilter === cat.filter;
                  return (
                    <button
                      key={`${cat.title}-${cat.filter}`}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setSelectedFilter(cat.filter);
                        setPage(1);
                      }}
                      className={`px-4 py-2 text-sm font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#004A77] text-[#C2E7FF]'
                          : 'bg-[#1D2026] text-[#C4C6D0] border border-[#44474F]/70 hover:text-[#E2E2E9] hover:bg-[#272B33]'
                      }`}
                    >
                      {cat.title}
                    </button>
                  );
                })}
              </div>
            )}

            {activeGenre && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#191C22] border border-white/[0.08] px-4 py-3">
                <div className="min-w-0">
                  <p className="text-xs text-[#8E9099]">
                    Menampilkan genre <span aria-hidden="true">·</span>{' '}
                    <span className="text-[#C4C6D0]">{activeProviderName}</span>
                  </p>
                  <h3 className="font-display text-base font-semibold text-[#E2E2E9] truncate mt-0.5">
                    {activeGenre.title}
                  </h3>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate({
                        view: 'catalog',
                        filter: activeGenre.filter,
                        label: activeGenre.title,
                      })
                    }
                    className="min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <span>Buka halaman penuh</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFilter(defaultFilter);
                      setPage(1);
                    }}
                    className="min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-full bg-[#1D2026] text-[#C4C6D0] border border-[#44474F]/70 hover:text-[#E2E2E9] hover:bg-[#272B33] transition-colors inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Featured Spotlight (Strictly from first real provider item) */}
          {!loading && !error && featuredPost && (
            <section className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1">
              <div className="grid grid-cols-1 md:grid-cols-[1fr_290px] gap-6 items-stretch">
                <div className="p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-6">
                  <div className="space-y-3">
                    <p className="text-xs font-medium text-[#A8C7FA]">
                      Unggulan Terbaru <span className="text-[#8E9099]" aria-hidden="true">·</span>{' '}
                      <span className="text-[#C4C6D0]">{activeProviderName}</span>
                    </p>
                    <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-[#E2E2E9] [text-wrap:balance]">
                      {featuredPost.title}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleOpenPost(featuredPost)}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-full bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD] transition-colors cursor-pointer"
                    >
                      <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                      <span>Lihat Detail</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate({ view: 'catalog' })}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors cursor-pointer"
                    >
                      <span>Buka Semua Katalog</span>
                    </button>
                  </div>
                </div>

                <div className="relative min-h-[240px] md:min-h-[300px] bg-[#1D2026]">
                  {featuredPost.image ? (
                    <img
                      src={featuredPost.image}
                      alt={featuredPost.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-[#272B33] to-[#191C22]" />
                  )}
                  <div
                    aria-hidden="true"
                    className="hidden md:block absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-[#191C22] to-transparent"
                  />
                </div>
              </div>
            </section>
          )}

          {/* Main Content Grid */}
          {loading ? (
            <PosterGridSkeleton count={12} />
          ) : error ? (
            <ErrorState
              title="Katalog gagal dimuat"
              message={error}
              onRetry={() => setRetryCount((c) => c + 1)}
            />
          ) : gridPosts.length === 0 && !featuredPost ? (
            pendingModerationCount > 0 ? (
              <EmptyState
                title="Memverifikasi keamanan konten di latar belakang"
                description="Konten baru sedang diperiksa secara asinkron agar hanya katalog yang aman yang ditampilkan. Daftar akan diperbarui otomatis."
                actionLabel="Muat ulang sekarang"
                onAction={() => {
                  setAutoRefreshCount(0);
                  setRetryCount((c) => c + 1);
                }}
              />
            ) : (
              <EmptyState
                title="Belum ada konten pada kategori ini"
                description="Provider tidak mengembalikan daftar judul untuk filter dan halaman ini."
                actionLabel="Kembali ke halaman 1"
                onAction={() => setPage(1)}
              />
            )
          ) : (
            <section className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
                {gridPosts.map((post, idx) => (
                  <MoviePosterCard
                    key={`${post.link}-${idx}`}
                    post={post}
                    subtitle={activeProviderName}
                    onSelect={handleOpenPost}
                  />
                ))}
              </div>

              {/* Pagination */}
              <div className="flex items-center justify-between pt-4 border-t border-white/[0.08]">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-full bg-[#1D2026] text-[#E2E2E9] border border-[#44474F]/70 hover:bg-[#272B33] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Sebelumnya</span>
                </button>

                <span className="text-xs font-mono tabular-nums text-[#8E9099]">
                  Halaman {page}
                </span>

                <button
                  type="button"
                  disabled={posts.length === 0}
                  onClick={() => setPage((p) => p + 1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-full bg-[#1D2026] text-[#E2E2E9] border border-[#44474F]/70 hover:bg-[#272B33] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <span>Berikutnya</span>
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </section>
          )}

        </>
      )}
    </div>
  );
}
