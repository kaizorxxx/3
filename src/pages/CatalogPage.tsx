import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { MoviePosterCard } from '../components/catalog/MoviePosterCard';
import {
  EmptyState,
  ErrorState,
  PosterGridSkeleton,
  ProviderSetupNotice,
} from '../components/states/StateViews';
import { AdapterError, providerAdapter } from '../services/providerAdapter';
import type {
  AppRoute,
  CatalogItem,
  Post,
  ProviderSummary,
  RuntimeStatus,
} from '../types/valora';

interface CatalogPageProps {
  runtimeStatus: RuntimeStatus | null;
  providers: ProviderSummary[];
  activeProviderId: string;
  onSelectProvider: (providerId: string) => void;
  onRefreshRuntime: () => void;
  refreshingRuntime: boolean;
  initialFilter?: string;
  initialLabel?: string;
  onNavigate: (route: AppRoute) => void;
}

export function CatalogPage({
  runtimeStatus,
  providers,
  activeProviderId,
  onSelectProvider,
  onRefreshRuntime,
  refreshingRuntime,
  initialFilter,
  initialLabel,
  onNavigate,
}: CatalogPageProps) {
  const [filter, setFilter] = useState<string | undefined>(initialFilter);
  const [activeLabel, setActiveLabel] = useState(initialLabel || 'Katalog');
  const [page, setPage] = useState(1);
  const [catalogDefs, setCatalogDefs] = useState<CatalogItem[]>([]);
  const [genres, setGenres] = useState<CatalogItem[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [pendingModerationCount, setPendingModerationCount] = useState(0);
  const [autoRefreshCount, setAutoRefreshCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const isReady = Boolean(runtimeStatus?.providersReady && providers.length > 0);

  useEffect(() => {
    setFilter(initialFilter);
    setActiveLabel(initialLabel || 'Katalog');
    setPage(1);
    setAutoRefreshCount(0);
  }, [initialFilter, initialLabel, activeProviderId]);

  useEffect(() => {
    setAutoRefreshCount(0);
  }, [filter, page]);

  useEffect(() => {
    if (!isReady || !activeProviderId) return;

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    providerAdapter
      .getCatalog({
        provider: activeProviderId,
        filter,
        page,
        limit: 24,
        signal: controller.signal,
      })
      .then((res) => {
        setCatalogDefs(res.catalog);
        setGenres(res.genres);
        setPosts(res.posts);
        setPendingModerationCount(res.moderation?.pendingCount ?? 0);
        if (filter === undefined && res.filter !== undefined) {
          setFilter(res.filter);
          const matchedCat = res.catalog.find((c) => c.filter === res.filter);
          if (matchedCat && !initialLabel) {
            setActiveLabel(matchedCat.title);
          }
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(
          err instanceof AdapterError
            ? err.message
            : 'Gagal memuat daftar katalog dari provider.'
        );
        setPosts([]);
        setPendingModerationCount(0);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [isReady, activeProviderId, filter, page, retryNonce]);

  useEffect(() => {
    if (loading || error || pendingModerationCount <= 0 || autoRefreshCount >= 4) {
      return;
    }
    const timer = window.setTimeout(() => {
      setAutoRefreshCount((c) => c + 1);
      setRetryNonce((n) => n + 1);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [loading, error, pendingModerationCount, autoRefreshCount]);

  if (!isReady) {
    return (
      <ProviderSetupNotice
        runtimeStatus={runtimeStatus}
        onRefresh={onRefreshRuntime}
        refreshing={refreshingRuntime}
      />
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
        <div>
          <p className="text-xs font-medium text-[#A8C7FA]">Katalog & Genre</p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#E2E2E9] mt-1">
            {activeLabel}
          </h1>
        </div>

        {providers.length > 1 && (
          <div className="flex items-center gap-2.5">
            <label htmlFor="catalog-provider-select" className="text-xs font-medium text-[#8E9099]">
              Provider
            </label>
            <select
              id="catalog-provider-select"
              value={activeProviderId}
              onChange={(e) => onSelectProvider(e.target.value)}
              className="bg-[#1D2026] border border-[#44474F] text-sm text-[#E2E2E9] rounded-xl px-3.5 py-2 focus:outline-none focus:border-[#A8C7FA] cursor-pointer"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id} className="bg-[#1D2026]">
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Category & Genre Filters (Dynamically from Provider) */}
      {(catalogDefs.length > 0 || genres.length > 0) && (
        <div className="space-y-4">
          {catalogDefs.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#8E9099]">Kategori</p>
              <div className="flex flex-wrap gap-2">
                {catalogDefs.map((cat) => {
                  const active = filter === cat.filter;
                  return (
                    <button
                      key={`cat-${cat.title}-${cat.filter}`}
                      type="button"
                      onClick={() => {
                        setFilter(cat.filter);
                        setActiveLabel(cat.title);
                        setPage(1);
                      }}
                      className={`px-4 py-2 text-sm font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#A8C7FA] text-[#062E6F] font-semibold'
                          : 'bg-[#1D2026] text-[#C4C6D0] border border-[#44474F]/70 hover:text-[#E2E2E9] hover:bg-[#272B33]'
                      }`}
                    >
                      {cat.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {genres.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#8E9099]">Genre</p>
              <div className="flex flex-wrap gap-2">
                {genres.map((genre) => {
                  const active = filter === genre.filter;
                  return (
                    <button
                      key={`genre-${genre.title}-${genre.filter}`}
                      type="button"
                      onClick={() => {
                        setFilter(genre.filter);
                        setActiveLabel(genre.title);
                        setPage(1);
                      }}
                      className={`px-3.5 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#004A77] text-[#C2E7FF]'
                          : 'bg-[#191C22] text-[#C4C6D0] border border-[#44474F]/70 hover:text-[#E2E2E9] hover:bg-[#272B33]'
                      }`}
                    >
                      {genre.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Results */}
      {loading ? (
        <PosterGridSkeleton count={12} />
      ) : error ? (
        <ErrorState
          title="Gagal memuat katalog"
          message={error}
          onRetry={() => setRetryNonce((n) => n + 1)}
        />
      ) : posts.length === 0 ? (
        pendingModerationCount > 0 ? (
          <EmptyState
            title="Memverifikasi keamanan konten di latar belakang"
            description="Konten baru sedang diperiksa secara asinkron. Halaman akan diperbarui otomatis setelah verifikasi selesai."
            actionLabel="Muat ulang sekarang"
            onAction={() => {
              setAutoRefreshCount(0);
              setRetryNonce((n) => n + 1);
            }}
          />
        ) : (
          <EmptyState
            title="Tidak ada judul ditemukan"
            description="Provider tidak mengembalikan konten untuk kategori atau halaman ini."
            actionLabel="Reset ke kategori utama"
            onAction={() => {
              setFilter('');
              setActiveLabel('Katalog');
              setPage(1);
            }}
          />
        )
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
            {posts.map((post, idx) => (
              <MoviePosterCard
                key={`${post.link}-${idx}`}
                post={post}
                onSelect={(selected) =>
                  onNavigate({
                    view: 'detail',
                    provider: selected.provider || activeProviderId,
                    link: selected.link,
                    title: selected.title,
                    image: selected.image,
                  })
                }
              />
            ))}
          </div>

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
        </div>
      )}
    </div>
  );
}
