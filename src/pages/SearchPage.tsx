import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpLeft,
  ChevronLeft,
  ChevronRight,
  History,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { MoviePosterCard } from '../components/catalog/MoviePosterCard';
import { SearchFilterBar } from '../components/search/SearchFilterBar';
import {
  EmptyState,
  ErrorState,
  PosterGridSkeleton,
  ProviderSetupNotice,
} from '../components/states/StateViews';
import { AdapterError, providerAdapter } from '../services/providerAdapter';
import { getContentMappingByImdb } from '../services/titleRouting';
import type {
  AppRoute,
  Info,
  Post,
  ProviderSummary,
  RuntimeStatus,
} from '../types/valora';
import {
  countActiveFilters,
  DEFAULT_SEARCH_FILTERS,
  extractPostSignals,
  formatPostSignalSubtitle,
  matchesSearchFilters,
  type SearchFilterState,
} from '../utils/searchFilters';

interface SearchPageProps {
  runtimeStatus: RuntimeStatus | null;
  providers: ProviderSummary[];
  activeProviderId: string;
  onSelectProvider: (providerId: string) => void;
  onRefreshRuntime: () => void;
  refreshingRuntime: boolean;
  initialQuery?: string;
  recentSearches: string[];
  onRecordRecentSearch: (query: string) => void;
  onRemoveRecentSearch: (query: string) => void;
  onClearRecentSearches: () => void;
  onNavigate: (route: AppRoute) => void;
}

function makePostKey(providerId: string, post: Post): string {
  return `${post.provider || providerId}::${post.link}`;
}

function extractDirectImdbInput(raw: string): string | undefined {
  const trimmed = raw.trim();
  const direct = trimmed.match(/^tt\d{5,12}$/i);
  if (direct) return direct[0].toLowerCase();
  const fromUrl = trimmed.match(/imdb\.com\/title\/(tt\d{5,12})/i);
  if (fromUrl?.[1]) return fromUrl[1].toLowerCase();
  return undefined;
}

export function SearchPage({
  runtimeStatus,
  providers,
  activeProviderId,
  onSelectProvider,
  onRefreshRuntime,
  refreshingRuntime,
  initialQuery = '',
  recentSearches,
  onRecordRecentSearch,
  onRemoveRecentSearch,
  onClearRecentSearches,
  onNavigate,
}: SearchPageProps) {
  const [inputValue, setInputValue] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery.trim());
  const [page, setPage] = useState(1);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // Interactive search refinement filters (Year, Quality 4K/HD, IMDb Rating Range)
  const [filters, setFilters] = useState<SearchFilterState>(DEFAULT_SEARCH_FILTERS);
  const [metaByKey, setMetaByKey] = useState<Record<string, Info | null>>({});
  const [enrichingProgress, setEnrichingProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const metaCacheRef = useRef<Record<string, Info | null>>({});

  const isReady = Boolean(runtimeStatus?.providersReady && providers.length > 0);
  const displayedRecentSearches = recentSearches.slice(0, 5);
  const activeFilterCount = countActiveFilters(filters);
  const needsMetaEnrichment =
    filters.imdbRange !== 'all' || filters.qualities.length > 0;

  // Sync when navigated to SearchPage with a new initialQuery
  useEffect(() => {
    const trimmed = initialQuery.trim();
    setInputValue(initialQuery);
    setDebouncedQuery(trimmed);
    setPage(1);
  }, [initialQuery]);

  // Debounce user typing (350ms) and reset page
  useEffect(() => {
    const trimmed = inputValue.trim();
    if (trimmed === debouncedQuery) return;
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [inputValue, debouncedQuery]);

  useEffect(() => {
    if (!isReady || !activeProviderId || !debouncedQuery) {
      setPosts([]);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    providerAdapter
      .search({
        provider: activeProviderId,
        query: debouncedQuery,
        page,
        limit: 24,
        signal: controller.signal,
      })
      .then((res) => {
        setPosts(res.posts);
        if (debouncedQuery.length >= 2) {
          onRecordRecentSearch(debouncedQuery);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(
          err instanceof AdapterError
            ? err.message
            : 'Pencarian ke provider gagal diproses.'
        );
        setPosts([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    isReady,
    activeProviderId,
    debouncedQuery,
    page,
    retryNonce,
    onRecordRecentSearch,
  ]);

  // Background moderated metadata enrichment when Quality or IMDb rating filters are active
  useEffect(() => {
    if (!needsMetaEnrichment || loading || posts.length === 0) {
      setEnrichingProgress(null);
      return;
    }

    const targets = posts.filter((post) => {
      const key = makePostKey(activeProviderId, post);
      if (key in metaCacheRef.current) return false;
      const baseSignals = extractPostSignals(post);
      const missingImdb =
        filters.imdbRange !== 'all' && baseSignals.imdbRating === undefined;
      const missingQuality =
        filters.qualities.length > 0 && baseSignals.qualities.length === 0;
      return missingImdb || missingQuality;
    });

    if (targets.length === 0) {
      setEnrichingProgress(null);
      return;
    }

    const controller = new AbortController();
    let completed = 0;
    const total = targets.length;
    setEnrichingProgress({ completed: 0, total });

    const fetchPostMeta = async (post: Post): Promise<Info | null> => {
      const provider = post.provider || activeProviderId;
      if (controller.signal.aborted) return null;
      try {
        const res = await providerAdapter.getMeta({
          provider,
          link: post.link,
          signal: controller.signal,
        });
        return res.meta;
      } catch {
        return null;
      }
    };

    const runQueue = async () => {
      let cursor = 0;
      const workerCount = Math.min(3, targets.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < targets.length && !controller.signal.aborted) {
          const current = targets[cursor++];
          const key = makePostKey(activeProviderId, current);
          const meta = await fetchPostMeta(current);
          if (controller.signal.aborted) return;

          metaCacheRef.current[key] = meta;
          completed += 1;
          setMetaByKey((prev) => ({ ...prev, [key]: meta }));
          setEnrichingProgress({ completed, total });
        }
      });

      await Promise.all(workers);
      if (!controller.signal.aborted) {
        setEnrichingProgress(null);
      }
    };

    void runQueue();

    return () => {
      controller.abort();
      setEnrichingProgress(null);
    };
  }, [
    needsMetaEnrichment,
    loading,
    posts,
    activeProviderId,
    filters.imdbRange,
    filters.qualities,
  ]);

  const enrichedEntries = useMemo(
    () =>
      posts.map((post) => {
        const key = makePostKey(activeProviderId, post);
        const meta = metaByKey[key] ?? undefined;
        const signals = extractPostSignals(post, meta);
        return { post, signals };
      }),
    [posts, activeProviderId, metaByKey]
  );

  const filteredEntries = useMemo(() => {
    if (activeFilterCount === 0) return enrichedEntries;
    return enrichedEntries.filter(({ signals }) =>
      matchesSearchFilters(signals, filters)
    );
  }, [enrichedEntries, activeFilterCount, filters]);

  const executeSearchImmediately = (query: string) => {
    const trimmed = query.trim();
    const directImdbId = extractDirectImdbInput(trimmed);
    if (directImdbId) {
      const cached = getContentMappingByImdb(directImdbId, activeProviderId);
      onNavigate({
        view: 'detail',
        provider: activeProviderId,
        link: cached && cached.provider === activeProviderId ? cached.link : '',
        imdbId: directImdbId,
        title: cached?.title,
        image: cached?.image,
      });
      return;
    }
    setInputValue(trimmed);
    setDebouncedQuery(trimmed);
    setPage(1);
    if (trimmed && trimmed === debouncedQuery) {
      setRetryNonce((n) => n + 1);
    }
  };

  const handleFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    executeSearchImmediately(inputValue);
  };

  const handleResetFilters = () => {
    setFilters(DEFAULT_SEARCH_FILTERS);
  };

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
    <div className="space-y-6">
      <div className="space-y-4 pb-6 border-b border-white/[0.07]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#ECEFF4]">
              Pencarian
            </h1>
            <p className="text-sm text-[#6E7788]">
              Temukan judul film atau serial langsung dari katalog provider aktif.
            </p>
          </div>

          {providers.length > 1 && (
            <div className="flex items-center gap-2.5">
              <label htmlFor="search-provider-select" className="text-xs font-medium text-[#6E7788]">
                Provider
              </label>
              <select
                id="search-provider-select"
                value={activeProviderId}
                onChange={(e) => {
                  onSelectProvider(e.target.value);
                  setPage(1);
                }}
                className="bg-[#161A22] border border-white/[0.1] text-sm text-[#ECEFF4] rounded-xl px-3.5 py-2 focus:outline-none focus:border-[#A8C7FA] cursor-pointer"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id} className="bg-[#161A22]">
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <form onSubmit={handleFormSubmit} className="relative max-w-2xl" role="search">
          <Search
            className="w-4 h-4 text-[#6E7788] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="search"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Ketik judul film atau serial..."
            autoFocus
            aria-label="Cari film atau serial"
            className="w-full h-11 pl-10 pr-10 rounded-xl bg-[#11141A] border border-white/[0.1] text-sm text-[#ECEFF4] placeholder:text-[#6E7788] focus:outline-none focus:border-[#A8C7FA] focus:bg-[#161A22] transition-colors"
          />
          {inputValue && (
            <button
              type="button"
              onClick={() => {
                setInputValue('');
                setDebouncedQuery('');
                setPage(1);
                inputRef.current?.focus();
              }}
              aria-label="Hapus kata kunci"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-[#6E7788] hover:text-[#ECEFF4] hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </form>

        {/* Compact Recent Searches quick-switch bar when results are active */}
        {debouncedQuery && displayedRecentSearches.length > 0 && (
          <div
            aria-label="Recent Searches"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-1"
          >
            <span className="text-xs font-medium text-[#6E7788] whitespace-nowrap shrink-0 mr-1">
              Recent Searches
            </span>
            {displayedRecentSearches.map((query) => {
              const isCurrent = query.toLowerCase() === debouncedQuery.toLowerCase();
              return (
                <div
                  key={query}
                  className={`inline-flex items-center rounded-lg border transition-colors shrink-0 ${
                    isCurrent
                      ? 'bg-[#163052] border-[#A8C7FA]/35 text-[#CBE3FF]'
                      : 'bg-[#11141A] border-white/[0.08] text-[#A6AEBE] hover:bg-[#1E232E] hover:text-[#ECEFF4]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => executeSearchImmediately(query)}
                    className="min-h-[34px] pl-3 pr-1.5 py-1 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] rounded-l-lg"
                  >
                    <History className="w-3.5 h-3.5 shrink-0 opacity-80" aria-hidden="true" />
                    <span className="max-w-[160px] truncate">{query}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveRecentSearch(query)}
                    aria-label={`Hapus "${query}" dari Recent Searches`}
                    className="min-h-[34px] w-7 flex items-center justify-center rounded-r-lg text-[#6E7788] hover:text-[#FFB4AB] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA]"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Interactive Filter Chips (Year, Quality 4K/HD, IMDb Rating Range) */}
      <SearchFilterBar
        filters={filters}
        onChange={setFilters}
        onReset={handleResetFilters}
        enrichingProgress={debouncedQuery ? enrichingProgress : null}
      />

      {!debouncedQuery ? (
        <div className="space-y-8">
          {/* Recent Searches Section (Last 5 Queries) */}
          {displayedRecentSearches.length > 0 && (
            <section
              aria-labelledby="recent-searches-heading"
              className="max-w-2xl space-y-3"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h2
                    id="recent-searches-heading"
                    className="font-display text-base font-semibold tracking-tight text-[#ECEFF4]"
                  >
                    Recent Searches
                  </h2>
                  <p className="text-xs text-[#6E7788] tabular-nums">
                    {displayedRecentSearches.length} pencarian terakhir · Ketuk untuk mencari ulang
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onClearRecentSearches}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg text-[#6E7788] hover:text-[#FFB4AB] hover:bg-white/[0.04] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA]"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Hapus semua</span>
                </button>
              </div>

              <ul className="rounded-2xl border border-white/[0.07] bg-[#11141A] divide-y divide-white/[0.06] overflow-hidden">
                {displayedRecentSearches.map((query) => (
                  <li key={query} className="flex items-stretch">
                    <button
                      type="button"
                      onClick={() => executeSearchImmediately(query)}
                      className="group flex-1 min-h-[50px] px-4 py-2.5 text-left flex items-center gap-3.5 hover:bg-[#161A22] transition-colors cursor-pointer min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A8C7FA]"
                    >
                      <span className="w-8 h-8 rounded-lg bg-[#161A22] border border-white/[0.07] text-[#A8C7FA] flex items-center justify-center shrink-0 group-hover:bg-[#163052] group-hover:border-[#A8C7FA]/25 transition-colors">
                        <History className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-[#ECEFF4] group-hover:text-[#CBE3FF] transition-colors truncate">
                          {query}
                        </span>
                      </span>
                      <ArrowUpLeft
                        className="w-4 h-4 text-[#6E7788] group-hover:text-[#A8C7FA] transition-colors shrink-0"
                        aria-hidden="true"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveRecentSearch(query)}
                      aria-label={`Hapus "${query}" dari Recent Searches`}
                      className="min-w-[44px] px-3 flex items-center justify-center text-[#6E7788] hover:text-[#FFB4AB] hover:bg-white/[0.04] transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A8C7FA]"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {displayedRecentSearches.length === 0 && (
            <EmptyState
              title="Cari judul dari provider aktif"
              description="Masukkan judul film atau serial pada kolom di atas. Kamu juga dapat memilih filter Tahun, Kualitas, atau Rating IMDb terlebih dahulu."
            />
          )}
        </div>
      ) : loading ? (
        <PosterGridSkeleton count={12} />
      ) : error ? (
        <ErrorState
          title="Pencarian gagal"
          message={error}
          onRetry={() => setRetryNonce((n) => n + 1)}
        />
      ) : posts.length === 0 ? (
        <EmptyState
          title={`Tidak ada hasil untuk "${debouncedQuery}"`}
          description="Coba kata kunci lain atau pilih provider aktif lain jika tersedia."
        />
      ) : filteredEntries.length === 0 ? (
        <EmptyState
          title="Tidak ada hasil yang cocok dengan filter"
          description={
            enrichingProgress
              ? `Sedang memeriksa detail kualitas & rating IMDb dari provider (${enrichingProgress.completed}/${enrichingProgress.total})...`
              : filters.imdbRange !== 'all'
                ? `Ditemukan ${posts.length} judul untuk "${debouncedQuery}", tetapi belum ada yang memenuhi filter aktif atau provider tidak menyertakan skor IMDb untuk judul tersebut.`
                : `Ditemukan ${posts.length} judul untuk "${debouncedQuery}", tetapi tidak ada yang sesuai dengan kombinasi filter Tahun/Kualitas saat ini.`
          }
          actionLabel="Reset filter"
          onAction={handleResetFilters}
        />
      ) : (
        <div className="space-y-6">
          <p className="text-xs text-[#6E7788] font-mono tabular-nums">
            {activeFilterCount > 0
              ? `Menampilkan ${filteredEntries.length} dari ${posts.length} hasil untuk “${debouncedQuery}” · Halaman ${page}`
              : `Menampilkan ${posts.length} hasil untuk “${debouncedQuery}” · Halaman ${page}`}
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {filteredEntries.map(({ post, signals }, idx) => (
              <MoviePosterCard
                key={`${post.link}-${idx}`}
                post={post}
                subtitle={formatPostSignalSubtitle(signals)}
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

          <div className="flex items-center justify-between pt-4 border-t border-white/[0.07]">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#161A22] text-[#ECEFF4] border border-white/[0.08] hover:bg-[#1E232E] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#161A22] text-[#ECEFF4] border border-white/[0.08] hover:bg-[#1E232E] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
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
