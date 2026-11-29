import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  Film,
  Link2,
  Play,
  RefreshCw,
} from 'lucide-react';
import { DetailSkeleton, EmptyState, ErrorState } from '../components/states/StateViews';
import { AdapterError, providerAdapter } from '../services/providerAdapter';
import {
  buildCanonicalTitleUrl,
  cacheImdbRouteMapping,
  normalizeImdbId,
} from '../services/titleRouting';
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
  imdbId?: string;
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
  onResolvedTitle?: (payload: {
    provider: string;
    link: string;
    imdbId?: string;
    title?: string;
    image?: string;
  }) => void;
  onCopyShareLink?: (url: string) => void;
  onNavigate: (route: AppRoute) => void;
  onBack: () => void;
}

export function DetailPage({
  provider,
  link,
  imdbId,
  fallbackTitle,
  fallbackImage,
  inWatchlist,
  onToggleWatchlist,
  onResolvedTitle,
  onCopyShareLink,
  onNavigate,
  onBack,
}: DetailPageProps) {
  const [meta, setMeta] = useState<Info | null>(null);
  const [resolvedLink, setResolvedLink] = useState(link);
  const [matchedInProvider, setMatchedInProvider] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [posterError, setPosterError] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [selectedLinkIdx, setSelectedLinkIdx] = useState(0);
  const [episodeSeasonFilter, setEpisodeSeasonFilter] = useState<string>('all');
  const [episodesByUrl, setEpisodesByUrl] = useState<Record<string, EpisodeLink[]>>({});
  const [episodesLoadingUrl, setEpisodesLoadingUrl] = useState<string | null>(null);
  const [episodesError, setEpisodesError] = useState<string | null>(null);

  const onResolvedTitleRef = useRef(onResolvedTitle);
  onResolvedTitleRef.current = onResolvedTitle;

  const loadedSignatureRef = useRef<string | null>(null);
  const normalizedRouteImdb = normalizeImdbId(imdbId);

  useEffect(() => {
    const targetSignature = `${provider}::${link || ''}::${normalizedRouteImdb || ''}::${retryNonce}`;

    // Skip redundant refetch if IMDb resolution just populated `link` for the exact same provider+imdbId
    if (
      link &&
      normalizedRouteImdb &&
      loadedSignatureRef.current === `${provider}::${link}::${normalizedRouteImdb}::${retryNonce}`
    ) {
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setPosterError(false);
    setSelectedLinkIdx(0);
    setEpisodeSeasonFilter('all');
    setEpisodesByUrl({});
    setEpisodesError(null);
    setResolvedLink(link);
    setMatchedInProvider(true);

    if (link) {
      providerAdapter
        .getMeta({ provider, link, title: fallbackTitle, signal: controller.signal })
        .then((res) => {
          const finalImdb = normalizeImdbId(res.meta.imdbId) || normalizedRouteImdb;
          const mergedMeta: Info = finalImdb ? { ...res.meta, imdbId: finalImdb } : res.meta;
          setMeta(mergedMeta);
          setResolvedLink(link);
          setMatchedInProvider(true);
          loadedSignatureRef.current = `${provider}::${link}::${finalImdb || ''}::${retryNonce}`;

          if (finalImdb) {
            cacheImdbRouteMapping(finalImdb, {
              provider,
              link,
              title: mergedMeta.title,
              image: mergedMeta.poster || mergedMeta.image,
            });
          }

          onResolvedTitleRef.current?.({
            provider,
            link,
            imdbId: finalImdb,
            title: mergedMeta.title,
            image: mergedMeta.poster || mergedMeta.image,
          });
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setError(
            err instanceof AdapterError
              ? err.message
              : 'Gagal memuat metadata konten dari provider.'
          );
          setMeta(null);
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    } else if (normalizedRouteImdb) {
      providerAdapter
        .resolveTitleByImdb({
          imdbId: normalizedRouteImdb,
          provider,
          signal: controller.signal,
        })
        .then((res) => {
          const finalImdb = normalizeImdbId(res.imdbId) || normalizedRouteImdb;
          const mergedMeta: Info = { ...res.meta, imdbId: finalImdb };
          setMeta(mergedMeta);
          setResolvedLink(res.link || '');
          setMatchedInProvider(res.matchedInProvider);
          loadedSignatureRef.current = `${res.provider}::${res.link || ''}::${finalImdb}::${retryNonce}`;

          if (res.link) {
            cacheImdbRouteMapping(finalImdb, {
              provider: res.provider,
              link: res.link,
              title: mergedMeta.title,
              image: mergedMeta.poster || mergedMeta.image,
            });
          }

          onResolvedTitleRef.current?.({
            provider: res.provider,
            link: res.link || '',
            imdbId: finalImdb,
            title: mergedMeta.title,
            image: mergedMeta.poster || mergedMeta.image,
          });
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setError(
            err instanceof AdapterError
              ? err.message
              : `Gagal memuat judul dengan IMDb ID ${normalizedRouteImdb}.`
          );
          setMeta(null);
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    } else {
      loadedSignatureRef.current = targetSignature;
      setError('Link konten atau IMDb ID tidak ditemukan.');
      setMeta(null);
      setLoading(false);
    }

    return () => controller.abort();
  }, [provider, link, normalizedRouteImdb, retryNonce]);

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

  const effectiveLink = resolvedLink || link;
  const resolvedImdbId = normalizeImdbId(meta?.imdbId) || normalizedRouteImdb;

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
      .getEpisodes({
        provider,
        url: epUrl,
        contentLink: effectiveLink || undefined,
        signal: controller.signal,
      })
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
  }, [activeGroup?.episodesLink, provider, effectiveLink, episodesByUrl]);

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
      contentLink: effectiveLink,
      playLink,
      imdbId: resolvedImdbId,
      type: resolvedType,
      title: meta?.title || fallbackTitle || 'Konten',
      episodeTitle,
      image: meta?.poster || meta?.image || fallbackImage || '',
      episodeQueue: queue && queue.length > 1 ? queue : undefined,
      currentEpisodeIndex:
        queue && queue.length > 1 && typeof queueIndex === 'number' ? queueIndex : undefined,
    });
  };

  const handleCopyLink = async () => {
    const sharePath = resolvedImdbId
      ? buildCanonicalTitleUrl(resolvedImdbId, provider)
      : window.location.pathname + window.location.search;
    const shareUrl = `${window.location.origin}${sharePath}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      onCopyShareLink?.(sharePath);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      onCopyShareLink?.(sharePath);
    }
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
        <ErrorState
          title="Detail konten tidak dapat dimuat"
          message={error || 'Provider tidak mengembalikan detail konten.'}
          onRetry={() => setRetryNonce((n) => n + 1)}
        />
      </div>
    );
  }

  const displayTitle = meta.title || fallbackTitle || 'Tanpa Judul';
  const posterUrl = meta.poster || meta.image || fallbackImage || '';
  const metadataParts: string[] = [];
  if (meta.type) metadataParts.push(meta.type);
  if (meta.rating) metadataParts.push(`Rating ${meta.rating}`);
  if (resolvedImdbId) metadataParts.push(`IMDb ${resolvedImdbId}`);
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
    <div className="space-y-8">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-[#A6AEBE] hover:text-[#ECEFF4] transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" aria-hidden="true" />
        <span>Kembali</span>
      </button>

      {/* Main Metadata Section */}
      <section className="rounded-2xl bg-[#11141A] border border-white/[0.07] p-5 sm:p-7">
        <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-6 sm:gap-8 items-start">
          <div className="aspect-[2/3] w-full max-w-[220px] rounded-xl overflow-hidden bg-[#161A22] border border-white/[0.08]">
            {posterUrl && !posterError ? (
              <img
                src={posterUrl}
                alt={displayTitle}
                referrerPolicy="no-referrer"
                onError={() => setPosterError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#1E232E] to-[#11141A]">
                <Film className="w-7 h-7 text-[#6E7788] mb-3" aria-hidden="true" />
                <span className="text-xs text-[#A6AEBE]">{displayTitle}</span>
              </div>
            )}
          </div>

          <div className="space-y-4 min-w-0">
            <div className="space-y-2">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#ECEFF4] [text-wrap:balance]">
                {displayTitle}
              </h1>

              {/* Clean Unboxed Metadata Line (Zero-Pill Discipline) */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-[13px] text-[#6E7788]">
                {metadataParts.map((part, idx) => (
                  <React.Fragment key={part}>
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    <span className="capitalize text-[#A6AEBE]">{part}</span>
                  </React.Fragment>
                ))}
              </div>
            </div>

            {meta.tags && meta.tags.length > 0 && (
              <p className="text-xs sm:text-sm text-[#A6AEBE]">
                <span className="text-[#6E7788] mr-2">Genre:</span>
                {meta.tags.join(' · ')}
              </p>
            )}

            {meta.synopsis && (
              <p className="text-sm text-[#A6AEBE] leading-relaxed max-w-3xl">
                {meta.synopsis}
              </p>
            )}

            {meta.cast && meta.cast.length > 0 && (
              <p className="text-xs sm:text-sm text-[#6E7788] max-w-3xl leading-relaxed">
                <span className="text-[#A6AEBE] mr-2">Pemeran:</span>
                {meta.cast.join(', ')}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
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
                  className="inline-flex items-center gap-2 px-4 h-10 text-sm font-semibold rounded-xl bg-[#A8C7FA] text-[#06244F] hover:bg-[#CBE3FF] transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                  <span>Putar Sekarang</span>
                </button>
              )}

              {effectiveLink && (
                <button
                  type="button"
                  onClick={() =>
                    onToggleWatchlist({
                      provider,
                      link: effectiveLink,
                      title: displayTitle,
                      image: posterUrl,
                      type: meta.type,
                    })
                  }
                  className={`inline-flex items-center gap-2 px-4 h-10 text-sm font-medium rounded-xl transition-colors cursor-pointer ${
                    inWatchlist
                      ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/30'
                      : 'bg-[#161A22] text-[#ECEFF4] border border-white/[0.08] hover:bg-[#1E232E]'
                  }`}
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
              )}

              {resolvedImdbId && (
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  title={`Salin link /title/${resolvedImdbId}`}
                  className="inline-flex items-center gap-2 px-3.5 h-10 text-sm font-medium rounded-xl bg-[#161A22] text-[#A6AEBE] hover:text-[#ECEFF4] border border-white/[0.08] hover:bg-[#1E232E] transition-colors cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-4 h-4 text-[#A8C7FA]" aria-hidden="true" />
                      <span className="text-[#ECEFF4]">Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="w-4 h-4" aria-hidden="true" />
                      <span className="font-mono text-xs">/title/{resolvedImdbId}</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Sources / Seasons & Episodes Section */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
          <div className="space-y-0.5">
            <h2 className="font-display text-base sm:text-lg font-semibold text-[#ECEFF4]">
              {hasDetectedSeasons || hasInlineSeasonFilter
                ? 'Season & Daftar Episode'
                : 'Sumber & Daftar Episode'}
            </h2>
            {activeGroup && (
              <p className="text-xs text-[#6E7788] tabular-nums">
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
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Primary Season / Group Dropdown */}
              <div className="relative min-w-[180px] sm:min-w-[216px]">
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
                  className="w-full appearance-none bg-[#11141A] hover:bg-[#161A22] border border-white/[0.1] text-sm font-medium text-[#ECEFF4] rounded-xl pl-3.5 pr-9 h-10 focus:outline-none focus:border-[#A8C7FA] transition-colors cursor-pointer"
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
                        className="bg-[#11141A] text-[#ECEFF4]"
                      >
                        {bucket.label}
                        {suffix}
                      </option>
                    );
                  })}
                </select>
                <ChevronDown
                  className="w-4 h-4 text-[#A6AEBE] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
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
                    className="w-full appearance-none bg-[#11141A] hover:bg-[#161A22] border border-white/[0.1] text-sm text-[#A6AEBE] rounded-xl pl-3.5 pr-9 h-10 focus:outline-none focus:border-[#A8C7FA] transition-colors cursor-pointer"
                  >
                    {activeSeasonBucket.items.map((item, vIdx) => (
                      <option
                        key={`${item.group.title}-${item.index}`}
                        value={String(item.index)}
                        className="bg-[#11141A] text-[#ECEFF4]"
                      >
                        {formatVariantLabel(item.group, vIdx)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="w-4 h-4 text-[#A6AEBE] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Quick Season Filter Bar (S01, S02, S03, ...) for multi-season linkList */}
        {hasDetectedSeasons && seasonBuckets.length > 1 && (
          <div className="inline-flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar p-1 rounded-xl bg-[#11141A] border border-white/[0.07]">
            <span className="text-[11px] font-medium text-[#6E7788] shrink-0 px-2">Season</span>
            <div role="tablist" aria-label="Filter Season" className="flex items-center gap-1">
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
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium tracking-wide transition-colors shrink-0 cursor-pointer border ${
                      isSelected
                        ? 'bg-[#163052] text-[#CBE3FF] border-[#A8C7FA]/30'
                        : 'text-[#A6AEBE] border-transparent hover:bg-white/[0.05] hover:text-[#ECEFF4]'
                    }`}
                  >
                    {bucket.code}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Inline Episode-Level Season Filter (Semua, S01, S02, ...) when episodes inside one group span multiple seasons */}
        {hasInlineSeasonFilter && (
          <div className="inline-flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar p-1 rounded-xl bg-[#11141A] border border-white/[0.07]">
            <span className="text-[11px] font-medium text-[#6E7788] shrink-0 px-2">Season</span>
            <div
              role="tablist"
              aria-label="Filter Season Episode"
              className="flex items-center gap-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={episodeSeasonFilter === 'all'}
                onClick={() => setEpisodeSeasonFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors shrink-0 cursor-pointer border ${
                  episodeSeasonFilter === 'all'
                    ? 'bg-[#163052] text-[#CBE3FF] border-[#A8C7FA]/30'
                    : 'text-[#A6AEBE] border-transparent hover:bg-white/[0.05] hover:text-[#ECEFF4]'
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
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium tracking-wide transition-colors shrink-0 cursor-pointer border ${
                      isSelected
                        ? 'bg-[#163052] text-[#CBE3FF] border-[#A8C7FA]/30'
                        : 'text-[#A6AEBE] border-transparent hover:bg-white/[0.05] hover:text-[#ECEFF4]'
                    }`}
                  >
                    {formatSeasonCode(seasonNum)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {linkList.length === 0 ? (
          !matchedInProvider ? (
            <EmptyState
              title="Belum tersedia di provider aktif"
              description={`Judul "${displayTitle}" (${resolvedImdbId || 'IMDb'}) belum ditemukan di provider ${provider}. Coba ganti provider di bagian atas atau cari langsung di halaman Pencarian.`}
              actionLabel={`Cari "${displayTitle}"`}
              onAction={() => onNavigate({ view: 'search', initialQuery: displayTitle })}
            />
          ) : (
            <EmptyState
              title="Belum ada sumber pemutaran"
              description="Provider tidak mengembalikan linkList untuk konten ini."
            />
          )
        ) : (
          <div className="space-y-6">
            {/* Direct Links inside Selected Group */}
            {filteredDirectLinks.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {filteredDirectLinks.map((dl, idx) => (
                  <button
                    key={`${dl.link}-${idx}`}
                    type="button"
                    onClick={() =>
                      handlePlay(dl.link, dl.title, dl.type, directLinksQueue, idx)
                    }
                    className="group flex items-center justify-between gap-4 px-4 py-3.5 rounded-xl bg-[#11141A] border border-white/[0.07] hover:bg-[#161A22] hover:border-white/[0.15] text-left transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-[#ECEFF4] group-hover:text-[#A8C7FA] transition-colors truncate">
                        {dl.title}
                      </p>
                      {dl.description && (
                        <p className="text-xs text-[#6E7788] mt-1 line-clamp-2">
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
                  <div className="flex items-center gap-2.5 text-sm text-[#A6AEBE] py-6">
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
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {filteredEpisodes.map((ep, idx) => (
                      <button
                        key={`${ep.link}-${idx}`}
                        type="button"
                        onClick={() =>
                          handlePlay(ep.link, ep.title, 'series', dynamicEpisodesQueue, idx)
                        }
                        className="group flex items-center justify-between gap-4 px-4 py-3.5 rounded-xl bg-[#11141A] border border-white/[0.07] hover:bg-[#161A22] hover:border-white/[0.15] text-left transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-[#ECEFF4] group-hover:text-[#A8C7FA] transition-colors truncate">
                            {ep.title}
                          </p>
                          {ep.description && (
                            <p className="text-xs text-[#6E7788] mt-1 line-clamp-2">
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
