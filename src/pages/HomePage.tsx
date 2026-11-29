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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  // Trending Now horizontal carousel state (from /api/trending for active provider)
  const [trendingPosts, setTrendingPosts] = useState<Post[]>([]);
  const [trendingFilter, setTrendingFilter] = useState<string | undefined>(undefined);
  const [trendingLabel, setTrendingLabel] = useState<string | undefined>(undefined);
  const [trendingLoading, setTrendingLoading] = useState(false);
  const [trendingError, setTrendingError] = useState<string | null>(null);
  const [trendingRetry, setTrendingRetry] = useState(0);
  const catalogSectionRef = useRef<HTMLDivElement>(null);

  const isReady = Boolean(runtimeStatus?.providersReady && providers.length > 0);

  useEffect(() => {
    setSelectedFilter(undefined);
    setPage(1);
    setTrendingFilter(undefined);
    setTrendingLabel(undefined);
  }, [activeProviderId]);

  useEffect(() => {
    if (!isReady || !activeProviderId) {
      setPosts([]);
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
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [isReady, activeProviderId, selectedFilter, page, retryCount]);

  // Fetch Trending Now titles for the selected provider
  useEffect(() => {
    if (!isReady || !activeProviderId) {
      setTrendingPosts([]);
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
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setTrendingError(
          err instanceof AdapterError
            ? err.message
            : 'Gagal memuat daftar Trending Now dari provider.'
        );
        setTrendingPosts([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setTrendingLoading(false);
        }
      });

    return () => controller.abort();
  }, [isReady, activeProviderId, trendingRetry]);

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
    <div className="space-y-9">
      {/* Continue Watching Section (Local Browser History) */}
      {continueWatching.length > 0 && (
        <section aria-labelledby="continue-watching-heading" className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2
              id="continue-watching-heading"
              className="font-display text-base sm:text-lg font-semibold tracking-tight text-[#ECEFF4]"
            >
              Lanjutkan Menonton
            </h2>
            <button
              type="button"
              onClick={() => onNavigate({ view: 'mylist' })}
              className="h-8 px-2.5 text-xs font-medium text-[#A8C7FA] hover:text-[#CBE3FF] hover:bg-white/[0.04] rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Lihat semua</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {continueWatching.slice(0, 4).map((item) => {
              const pct =
                item.durationSeconds > 0
                  ? Math.min(100, Math.round((item.positionSeconds / item.durationSeconds) * 100))
                  : 0;
              return (
                <div
                  key={item.id}
                  className="group relative rounded-xl border border-white/[0.07] bg-[#11141A] overflow-hidden flex items-stretch transition-colors hover:bg-[#161A22] hover:border-white/[0.14]"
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
                    className="flex-1 flex items-center gap-3 p-3 text-left transition-colors cursor-pointer min-w-0"
                  >
                    <div className="w-12 h-[68px] rounded-lg bg-[#1E232E] overflow-hidden shrink-0 flex items-center justify-center">
                      {item.image ? (
                        <img
                          src={item.image}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Play className="w-4 h-4 text-[#6E7788]" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-[13px] font-medium text-[#ECEFF4] truncate">{item.title}</p>
                      {item.episodeTitle && (
                        <p className="text-xs text-[#A6AEBE] truncate">{item.episodeTitle}</p>
                      )}
                      <p className="text-[11px] font-mono tabular-nums text-[#6E7788]">
                        {formatTime(item.positionSeconds)} / {formatTime(item.durationSeconds)}
                      </p>
                      <div className="h-1 w-full bg-[#272D3B] rounded-full overflow-hidden mt-1.5">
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
                    className="px-2.5 text-[#6E7788] hover:text-[#FFB4AB] hover:bg-white/[0.04] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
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
            onSelectPost={handleOpenPost}
            onRetry={() => setTrendingRetry((c) => c + 1)}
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
          <div ref={catalogSectionRef} className="space-y-4 scroll-mt-20">
            {catalogDefs.length > 0 && (
              <div className="inline-flex max-w-full overflow-x-auto no-scrollbar p-1 rounded-xl bg-[#11141A] border border-white/[0.07]">
                <div
                  role="tablist"
                  aria-label="Kategori katalog"
                  className="flex items-center gap-1"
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
                        className={`px-3.5 py-1.5 text-xs sm:text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/25'
                            : 'text-[#A6AEBE] hover:text-[#ECEFF4] hover:bg-white/[0.04] border border-transparent'
                        }`}
                      >
                        {cat.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activeGenre && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#11141A] border border-white/[0.07] px-4 py-3">
                <div className="min-w-0">
                  <p className="text-xs text-[#6E7788]">
                    Menampilkan genre <span aria-hidden="true">·</span>{' '}
                    <span className="text-[#A6AEBE]">{activeProviderName}</span>
                  </p>
                  <h3 className="font-display text-sm sm:text-base font-semibold text-[#ECEFF4] truncate mt-0.5">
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
                    className="h-9 px-3.5 text-xs font-medium rounded-lg bg-[#1E232E] text-[#ECEFF4] hover:bg-[#272D3B] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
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
                    className="h-9 px-3 text-xs font-medium rounded-lg bg-[#161A22] text-[#A6AEBE] border border-white/[0.08] hover:text-[#ECEFF4] hover:bg-[#1E232E] transition-colors inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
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
            <section className="relative overflow-hidden rounded-2xl border border-white/[0.07] bg-[#11141A]">
              <div className="grid grid-cols-1 md:grid-cols-[1fr_280px] gap-6 items-stretch">
                <div className="p-6 sm:p-8 flex flex-col justify-between gap-6">
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-[#A8C7FA]">
                      Unggulan Terbaru{' '}
                      <span className="text-[#6E7788] mx-1" aria-hidden="true">
                        ·
                      </span>{' '}
                      <span className="text-[#A6AEBE]">{activeProviderName}</span>
                    </p>
                    <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#ECEFF4] [text-wrap:balance]">
                      {featuredPost.title}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleOpenPost(featuredPost)}
                      className="inline-flex items-center gap-2 px-4 h-10 text-sm font-semibold rounded-xl bg-[#A8C7FA] text-[#06244F] hover:bg-[#CBE3FF] transition-colors cursor-pointer"
                    >
                      <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                      <span>Lihat Detail</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate({ view: 'catalog' })}
                      className="inline-flex items-center gap-2 px-4 h-10 text-sm font-medium rounded-xl bg-[#161A22] text-[#ECEFF4] border border-white/[0.08] hover:bg-[#1E232E] transition-colors cursor-pointer"
                    >
                      <span>Buka Semua Katalog</span>
                    </button>
                  </div>
                </div>

                <div className="relative min-h-[220px] md:min-h-[260px] bg-[#161A22]">
                  {featuredPost.image ? (
                    <img
                      src={featuredPost.image}
                      alt={featuredPost.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-[#1E232E] to-[#11141A]" />
                  )}
                  <div
                    aria-hidden="true"
                    className="hidden md:block absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-[#11141A] to-transparent"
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
            <EmptyState
              title="Belum ada konten pada kategori ini"
              description="Provider tidak mengembalikan daftar judul untuk filter dan halaman ini."
              actionLabel="Kembali ke halaman 1"
              onAction={() => setPage(1)}
            />
          ) : (
            <section className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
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
              <div className="flex items-center justify-between pt-4 border-t border-white/[0.07]">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs sm:text-sm font-medium rounded-xl bg-[#11141A] text-[#ECEFF4] border border-white/[0.08] hover:bg-[#161A22] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Sebelumnya</span>
                </button>

                <span className="text-xs font-mono tabular-nums text-[#6E7788]">
                  Halaman {page}
                </span>

                <button
                  type="button"
                  disabled={posts.length === 0}
                  onClick={() => setPage((p) => p + 1)}
                  className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs sm:text-sm font-medium rounded-xl bg-[#11141A] text-[#ECEFF4] border border-white/[0.08] hover:bg-[#161A22] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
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
