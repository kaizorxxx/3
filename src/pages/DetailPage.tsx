import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  Film,
  Play,
  RefreshCw,
} from 'lucide-react';
import { DetailSkeleton, EmptyState, ErrorState } from '../components/states/StateViews';
import { AdapterError, providerAdapter } from '../services/providerAdapter';
import type {
  AppRoute,
  ContentLink,
  EpisodeLink,
  Info,
  WatchQueueItem,
} from '../types/valora';

interface SeasonBucket {
  key: string;
  code: string;
  label: string;
  seasonNumber: number | null;
  items: Array<{ group: ContentLink; index: number }>;
}

function formatSeasonCode(num: number): string {
  return `S${String(num).padStart(2, '0')}`;
}

function extractSeasonNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Ignore multi-season combined packs like "Season 1-3" or "S01-S03"
  if (
    /\b(?:season|musim)\s*:?\s*\d{1,2}\s*[-–&/]\s*(?:(?:season|musim)\s*:?\s*)?\d{1,2}\b/i.test(
      trimmed
    ) ||
    /\bs0*\d{1,2}\s*[-–&/]\s*s0*\d{1,2}\b/i.test(trimmed)
  ) {
    return null;
  }

  const seasonWord = trimmed.match(/\b(?:season|musim)\s*:?\s*0*(\d{1,2})\b/i);
  if (seasonWord) {
    const num = Number(seasonWord[1]);
    if (Number.isInteger(num) && num >= 0 && num <= 99) {
      return num;
    }
  }

  // Matches S01, S1, S01E01, S01.E01, S01-E08, etc.
  const shortSeason = trimmed.match(
    /\bs0*(\d{1,2})(?=(?:\s*[.\-_]?\s*(?:e|ep|episode)\s*\d|\b))/i
  );
  if (shortSeason) {
    const num = Number(shortSeason[1]);
    if (Number.isInteger(num) && num >= 0 && num <= 99) {
      return num;
    }
  }

  return null;
}

function parseSeasonLabel(group: ContentLink, fallbackIndex: number): {
  key: string;
  code: string;
  label: string;
  seasonNumber: number | null;
} {
  const rawTitle = (group.title || '').trim();
  const num = extractSeasonNumber(rawTitle);
  if (num !== null) {
    const code = formatSeasonCode(num);
    return {
      key: `season-${num}`,
      code,
      label: `${code} · Season ${num}`,
      seasonNumber: num,
    };
  }
  return {
    key: `group-${fallbackIndex}`,
    code: rawTitle || `Sumber ${fallbackIndex + 1}`,
    label: rawTitle || `Sumber ${fallbackIndex + 1}`,
    seasonNumber: null,
  };
}

function buildSeasonBuckets(linkList: ContentLink[]): {
  buckets: SeasonBucket[];
  hasDetectedSeasons: boolean;
} {
  const map = new Map<string, SeasonBucket>();
  let detectedCount = 0;

  linkList.forEach((group, index) => {
    const parsed = parseSeasonLabel(group, index);
    if (parsed.seasonNumber !== null) {
      detectedCount += 1;
    }
    const existing = map.get(parsed.key);
    if (existing) {
      existing.items.push({ group, index });
    } else {
      map.set(parsed.key, {
        key: parsed.key,
        code: parsed.code,
        label: parsed.label,
        seasonNumber: parsed.seasonNumber,
        items: [{ group, index }],
      });
    }
  });

  const buckets = Array.from(map.values());
  if (detectedCount > 0) {
    buckets.sort((a, b) => {
      if (a.seasonNumber !== null && b.seasonNumber !== null) {
        return a.seasonNumber - b.seasonNumber;
      }
      if (a.seasonNumber !== null) return -1;
      if (b.seasonNumber !== null) return 1;
      return 0;
    });
  }

  return {
    buckets,
    hasDetectedSeasons: detectedCount > 0,
  };
}

function formatVariantLabel(group: ContentLink, variantIdx: number): string {
  const parts: string[] = [];
  if (group.quality && !group.title.toLowerCase().includes(group.quality.toLowerCase())) {
    parts.push(group.quality);
  }
  const stripped = group.title
    .replace(/\b(?:season|musim)\s*:?\s*0*\d{1,2}\b/gi, '')
    .replace(/\bs0*\d{1,2}\b/gi, '')
    .replace(/^[\s\-–—·|:]+|[\s\-–—·|:]+$/g, '')
    .trim();
  if (stripped) {
    parts.unshift(stripped);
  }
  if (parts.length > 0) {
    return parts.join(' · ');
  }
  return group.quality || `Sumber ${variantIdx + 1}`;
}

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
  const [episodeSeasonFilter, setEpisodeSeasonFilter] = useState<string>('all');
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
    setEpisodeSeasonFilter('all');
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
  const { buckets: seasonBuckets, hasDetectedSeasons } = useMemo(
    () => buildSeasonBuckets(linkList),
    [linkList]
  );

  // Ensure initial selectedLinkIdx aligns with the first sorted season bucket when metadata arrives
  useEffect(() => {
    if (seasonBuckets.length > 0) {
      setSelectedLinkIdx(seasonBuckets[0].items[0].index);
    } else {
      setSelectedLinkIdx(0);
    }
  }, [seasonBuckets]);

  const activeSeasonBucket = useMemo(() => {
    return (
      seasonBuckets.find((bucket) =>
        bucket.items.some((item) => item.index === selectedLinkIdx)
      ) || seasonBuckets[0]
    );
  }, [seasonBuckets, selectedLinkIdx]);

  const activeGroup = linkList[selectedLinkIdx] || activeSeasonBucket?.items[0]?.group;

  // Reset inline episode-level season filter when switching groups
  useEffect(() => {
    setEpisodeSeasonFilter('all');
  }, [selectedLinkIdx]);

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

  const handlePlay = (
    playLink: string,
    episodeTitle?: string,
    explicitType?: string,
    queue?: WatchQueueItem[],
    queueIndex?: number
  ) => {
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
      episodeQueue: queue && queue.length > 1 ? queue : undefined,
      currentEpisodeIndex:
        queue && queue.length > 1 && typeof queueIndex === 'number' ? queueIndex : undefined,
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

  const activeDirectLinks = activeGroup?.directLinks || [];

  // Detect per-episode season numbers (e.g. S01E01, S02E01) when a single group mixes multiple seasons
  const inlineSeasonNumSet = new Set<number>();
  for (const ep of activeEpisodes) {
    const s = extractSeasonNumber(ep.title);
    if (s !== null) inlineSeasonNumSet.add(s);
  }
  for (const dl of activeDirectLinks) {
    const s = extractSeasonNumber(dl.title);
    if (s !== null) inlineSeasonNumSet.add(s);
  }
  const inlineSeasonNumbers = Array.from(inlineSeasonNumSet).sort((a, b) => a - b);

  const hasInlineSeasonFilter = inlineSeasonNumbers.length > 1;
  const effectiveInlineSeason =
    hasInlineSeasonFilter && episodeSeasonFilter !== 'all' ? Number(episodeSeasonFilter) : null;

  const filteredDirectLinks =
    effectiveInlineSeason === null
      ? activeDirectLinks
      : activeDirectLinks.filter((dl) => extractSeasonNumber(dl.title) === effectiveInlineSeason);

  const filteredEpisodes =
    effectiveInlineSeason === null
      ? activeEpisodes
      : activeEpisodes.filter((ep) => extractSeasonNumber(ep.title) === effectiveInlineSeason);

  const directLinksQueue: WatchQueueItem[] = filteredDirectLinks.map((dl) => ({
    playLink: dl.link,
    title: displayTitle,
    episodeTitle: dl.title,
    type:
      dl.type === 'series' ||
      meta.type?.toLowerCase().includes('series') ||
      hasDetectedSeasons ||
      hasInlineSeasonFilter ||
      filteredDirectLinks.length > 1
        ? 'series'
        : 'movie',
  }));

  const dynamicEpisodesQueue: WatchQueueItem[] = filteredEpisodes.map((ep) => ({
    playLink: ep.link,
    title: displayTitle,
    episodeTitle: ep.title,
    type: 'series',
  }));

  // Primary direct play target (first direct link in active season or first loaded episode)
  const firstDirectLink = filteredDirectLinks[0] || linkList[0]?.directLinks?.[0];
  const firstPlayableEpisode = filteredEpisodes[0];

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
            {(firstDirectLink || firstPlayableEpisode) && (
              <button
                type="button"
                onClick={() => {
                  if (firstPlayableEpisode) {
                    handlePlay(
                      firstPlayableEpisode.link,
                      firstPlayableEpisode.title,
                      'series',
                      dynamicEpisodesQueue,
                      0
                    );
                  } else if (firstDirectLink) {
                    const useActiveQueue = filteredDirectLinks[0]?.link === firstDirectLink.link;
                    handlePlay(
                      firstDirectLink.link,
                      firstDirectLink.title,
                      firstDirectLink.type,
                      useActiveQueue ? directLinksQueue : undefined,
                      useActiveQueue ? 0 : undefined
                    );
                  }
                }}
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
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="font-display text-lg font-semibold text-[#E2E2E9]">
              {hasDetectedSeasons || hasInlineSeasonFilter
                ? 'Season & Daftar Episode'
                : 'Sumber & Daftar Episode'}
            </h2>
            {activeGroup && (
              <p className="text-xs text-[#8E9099]">
                {filteredEpisodes.length > 0
                  ? `${filteredEpisodes.length} episode tersedia${
                      effectiveInlineSeason !== null
                        ? ` (${formatSeasonCode(effectiveInlineSeason)})`
                        : ''
                    }`
                  : filteredDirectLinks.length > 0
                    ? `${filteredDirectLinks.length} ${
                        hasDetectedSeasons || hasInlineSeasonFilter ? 'episode / sumber' : 'sumber'
                      } tersedia${
                        effectiveInlineSeason !== null
                          ? ` (${formatSeasonCode(effectiveInlineSeason)})`
                          : ''
                      }`
                    : activeGroup.episodesLink && episodesLoadingUrl === activeGroup.episodesLink
                      ? 'Memuat daftar episode...'
                      : activeGroup.title}
              </p>
            )}
          </div>

          {seasonBuckets.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              {/* Primary Season / Group Dropdown */}
              <div className="relative min-w-[180px] sm:min-w-[220px]">
                <label htmlFor="detail-season-select" className="sr-only">
                  {hasDetectedSeasons ? 'Pilih Season' : 'Pilih Sumber'}
                </label>
                <select
                  id="detail-season-select"
                  value={activeSeasonBucket?.key || ''}
                  onChange={(e) => {
                    const nextBucket = seasonBuckets.find((b) => b.key === e.target.value);
                    if (nextBucket && nextBucket.items.length > 0) {
                      setSelectedLinkIdx(nextBucket.items[0].index);
                    }
                  }}
                  className="w-full appearance-none bg-[#1D2026] hover:bg-[#272B33] border border-[#44474F] text-sm font-medium text-[#E2E2E9] rounded-xl pl-4 pr-10 py-2.5 focus:outline-none focus:border-[#A8C7FA] transition-colors cursor-pointer"
                >
                  {seasonBuckets.map((bucket) => {
                    const singleGroup = bucket.items.length === 1 ? bucket.items[0].group : null;
                    const suffix =
                      singleGroup?.quality &&
                      !bucket.label.toLowerCase().includes(singleGroup.quality.toLowerCase())
                        ? ` · ${singleGroup.quality}`
                        : '';
                    return (
                      <option
                        key={bucket.key}
                        value={bucket.key}
                        className="bg-[#1D2026] text-[#E2E2E9]"
                      >
                        {bucket.label}
                        {suffix}
                      </option>
                    );
                  })}
                </select>
                <ChevronDown
                  className="w-4 h-4 text-[#C4C6D0] pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
              </div>

              {/* Secondary Quality / Variant Dropdown when selected Season has multiple sources */}
              {activeSeasonBucket && activeSeasonBucket.items.length > 1 && (
                <div className="relative min-w-[150px]">
                  <label htmlFor="detail-variant-select" className="sr-only">
                    Pilih Kualitas / Versi
                  </label>
                  <select
                    id="detail-variant-select"
                    value={String(selectedLinkIdx)}
                    onChange={(e) => setSelectedLinkIdx(Number(e.target.value))}
                    className="w-full appearance-none bg-[#1D2026] hover:bg-[#272B33] border border-[#44474F] text-sm text-[#C4C6D0] rounded-xl pl-3.5 pr-9 py-2.5 focus:outline-none focus:border-[#A8C7FA] transition-colors cursor-pointer"
                  >
                    {activeSeasonBucket.items.map((item, vIdx) => (
                      <option
                        key={`${item.group.title}-${item.index}`}
                        value={String(item.index)}
                        className="bg-[#1D2026] text-[#E2E2E9]"
                      >
                        {formatVariantLabel(item.group, vIdx)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="w-4 h-4 text-[#C4C6D0] pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Quick Season Filter Bar (S01, S02, S03, ...) for multi-season linkList */}
        {hasDetectedSeasons && seasonBuckets.length > 1 && (
          <div
            role="tablist"
            aria-label="Filter Season"
            className="flex items-center gap-2 overflow-x-auto pb-1"
          >
            <span className="text-xs font-medium text-[#8E9099] shrink-0 mr-1">Filter:</span>
            {seasonBuckets.map((bucket) => {
              const isSelected = activeSeasonBucket?.key === bucket.key;
              return (
                <button
                  key={bucket.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    if (bucket.items.length > 0) {
                      setSelectedLinkIdx(bucket.items[0].index);
                    }
                  }}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold tracking-wide transition-colors shrink-0 cursor-pointer border ${
                    isSelected
                      ? 'bg-[#A8C7FA] text-[#062E6F] border-[#A8C7FA]'
                      : 'bg-[#1D2026] text-[#C4C6D0] border-[#44474F]/70 hover:bg-[#272B33] hover:text-[#E2E2E9]'
                  }`}
                >
                  {bucket.code}
                </button>
              );
            })}
          </div>
        )}

        {/* Inline Episode-Level Season Filter (Semua, S01, S02, ...) when episodes inside one group span multiple seasons */}
        {hasInlineSeasonFilter && (
          <div
            role="tablist"
            aria-label="Filter Season Episode"
            className="flex items-center gap-2 overflow-x-auto pb-1"
          >
            <span className="text-xs font-medium text-[#8E9099] shrink-0 mr-1">
              Filter Season:
            </span>
            <button
              type="button"
              role="tab"
              aria-selected={episodeSeasonFilter === 'all'}
              onClick={() => setEpisodeSeasonFilter('all')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors shrink-0 cursor-pointer border ${
                episodeSeasonFilter === 'all'
                  ? 'bg-[#A8C7FA] text-[#062E6F] border-[#A8C7FA]'
                  : 'bg-[#1D2026] text-[#C4C6D0] border-[#44474F]/70 hover:bg-[#272B33] hover:text-[#E2E2E9]'
              }`}
            >
              Semua
            </button>
            {inlineSeasonNumbers.map((seasonNum) => {
              const value = String(seasonNum);
              const isSelected = episodeSeasonFilter === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setEpisodeSeasonFilter(value)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold tracking-wide transition-colors shrink-0 cursor-pointer border ${
                    isSelected
                      ? 'bg-[#A8C7FA] text-[#062E6F] border-[#A8C7FA]'
                      : 'bg-[#1D2026] text-[#C4C6D0] border-[#44474F]/70 hover:bg-[#272B33] hover:text-[#E2E2E9]'
                  }`}
                >
                  {formatSeasonCode(seasonNum)}
                </button>
              );
            })}
          </div>
        )}

        {linkList.length === 0 ? (
          <EmptyState
            title="Belum ada sumber pemutaran"
            description="Provider tidak mengembalikan linkList untuk konten ini."
          />
        ) : (
          <div className="space-y-6">
            {/* Direct Links inside Selected Group */}
            {filteredDirectLinks.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredDirectLinks.map((dl, idx) => (
                  <button
                    key={`${dl.link}-${idx}`}
                    type="button"
                    onClick={() =>
                      handlePlay(dl.link, dl.title, dl.type, directLinksQueue, idx)
                    }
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
                ) : filteredEpisodes.length === 0 ? (
                  <EmptyState
                    title="Daftar episode kosong"
                    description="Provider tidak mengembalikan episode untuk season ini."
                  />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {filteredEpisodes.map((ep, idx) => (
                      <button
                        key={`${ep.link}-${idx}`}
                        type="button"
                        onClick={() =>
                          handlePlay(ep.link, ep.title, 'series', dynamicEpisodesQueue, idx)
                        }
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
