import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Film, RefreshCw } from 'lucide-react';
import type { Post } from '../../types/valora';

interface TrendingCarouselProps {
  posts: Post[];
  providerName: string;
  sectionLabel?: string;
  loading: boolean;
  error: string | null;
  pendingModerationCount: number;
  onSelectPost: (post: Post) => void;
  onRetry: () => void;
  onViewAll: () => void;
}

interface TrendingCardProps {
  post: Post;
  rank: number;
  providerName: string;
  onSelect: (post: Post) => void;
}

function TrendingCard({ post, rank, providerName, onSelect }: TrendingCardProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const showImage = Boolean(post.image) && !imageFailed;
  const formattedRank = String(rank).padStart(2, '0');

  return (
    <button
      type="button"
      onClick={() => onSelect(post)}
      className="group shrink-0 snap-start w-[156px] sm:w-[176px] md:w-[192px] text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] rounded-2xl cursor-pointer"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-[#1D2026] mui-elevation-1 transition-transform duration-200 ease-out group-hover:-translate-y-1">
        {showImage ? (
          <img
            src={post.image}
            alt={post.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="w-full h-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-b from-[#272B33] to-[#191C22]">
            <Film className="w-7 h-7 text-[#8E9099] mb-3" aria-hidden="true" />
            <span className="text-xs text-[#C4C6D0] line-clamp-3 leading-snug">
              {post.title}
            </span>
          </div>
        )}

        {/* Measured bottom scrim for rank legibility */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#111318]/90 via-[#111318]/35 to-transparent"
        />

        <span
          aria-label={`Peringkat ${rank}`}
          className="pointer-events-none absolute bottom-2.5 left-3 font-display text-2xl font-bold leading-none tracking-tight tabular-nums text-[#E2E2E9]/95 drop-shadow-[0_2px_8px_rgba(0,0,0,0.65)]"
        >
          {formattedRank}
        </span>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[#A8C7FA]/0 group-hover:bg-[#A8C7FA]/[0.06] transition-colors duration-200"
        />
      </div>

      <div className="mt-2.5 px-0.5 space-y-0.5">
        <h3 className="text-sm font-medium text-[#E2E2E9] leading-snug line-clamp-2 group-hover:text-[#A8C7FA] transition-colors">
          {post.title}
        </h3>
        <p className="text-xs text-[#8E9099] truncate">{providerName}</p>
      </div>
    </button>
  );
}

export function TrendingCarousel({
  posts,
  providerName,
  sectionLabel,
  loading,
  error,
  pendingModerationCount,
  onSelectPost,
  onRetry,
  onViewAll,
}: TrendingCarouselProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncScrollBounds = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    syncScrollBounds();
    const el = scrollerRef.current;
    if (!el) return;

    const handleScroll = () => syncScrollBounds();
    el.addEventListener('scroll', handleScroll, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => syncScrollBounds());
      ro.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', handleScroll);
      ro?.disconnect();
    };
  }, [posts.length, loading, syncScrollBounds]);

  const scrollByViewport = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = Math.max(320, Math.round(el.clientWidth * 0.78));
    el.scrollBy({
      left: direction * distance,
      behavior: 'smooth',
    });
  };

  // Hide empty section only when completely finished and nothing is pending or errored
  if (!loading && !error && posts.length === 0 && pendingModerationCount === 0) {
    return null;
  }

  return (
    <section aria-labelledby="trending-now-heading" className="space-y-4">
      {/* Header Row */}
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <h2
            id="trending-now-heading"
            className="font-display text-lg sm:text-xl font-semibold tracking-tight text-[#E2E2E9]"
          >
            Trending Now
          </h2>
          <p className="text-xs text-[#8E9099] truncate">
            <span>{sectionLabel || 'Populer & Rilisan Terbaru'}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="text-[#C4C6D0]">{providerName}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!loading && !error && posts.length > 0 && (
            <div className="hidden sm:flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollByViewport(-1)}
                disabled={!canScrollLeft}
                aria-label="Geser Trending Now ke kiri"
                className="w-10 h-10 rounded-full bg-[#1D2026] border border-[#44474F]/70 text-[#E2E2E9] hover:bg-[#272B33] disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => scrollByViewport(1)}
                disabled={!canScrollRight}
                aria-label="Geser Trending Now ke kanan"
                className="w-10 h-10 rounded-full bg-[#1D2026] border border-[#44474F]/70 text-[#E2E2E9] hover:bg-[#272B33] disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onViewAll}
            className="min-h-[40px] px-2 text-xs font-medium text-[#A8C7FA] hover:text-[#D3E3FD] transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Lihat semua</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Body States */}
      {loading ? (
        <div
          aria-busy="true"
          aria-label="Memuat film Trending Now"
          className="flex gap-4 overflow-hidden pb-1"
        >
          {Array.from({ length: 7 }).map((_, idx) => (
            <div
              key={idx}
              className="shrink-0 w-[156px] sm:w-[176px] md:w-[192px] space-y-2.5 animate-pulse"
            >
              <div className="aspect-[2/3] w-full rounded-2xl bg-[#1D2026]" />
              <div className="h-3.5 w-4/5 rounded-md bg-[#1D2026]" />
              <div className="h-3 w-1/2 rounded-md bg-[#191C22]" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#191C22] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs sm:text-sm text-[#C4C6D0]">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Coba lagi</span>
          </button>
        </div>
      ) : posts.length === 0 && pendingModerationCount > 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#191C22] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs sm:text-sm text-[#C4C6D0]">
            Memverifikasi daftar Trending Now di latar belakang...
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Segarkan</span>
          </button>
        </div>
      ) : (
        <div className="relative">
          <div
            ref={scrollerRef}
            role="region"
            aria-label="Carousel film Trending Now"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                scrollByViewport(1);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                scrollByViewport(-1);
              }
            }}
            className="flex gap-4 overflow-x-auto no-scrollbar snap-x snap-mandatory scroll-smooth pb-2 pt-1 -mx-1 px-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA]/60 rounded-2xl"
          >
            {posts.map((post, idx) => (
              <TrendingCard
                key={`${post.link}-${idx}`}
                post={post}
                rank={idx + 1}
                providerName={providerName}
                onSelect={onSelectPost}
              />
            ))}
          </div>

          {/* Subtle horizontal scroll affordance edge fades on desktop */}
          {canScrollLeft && (
            <div
              aria-hidden="true"
              className="hidden sm:block pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-[#111318] to-transparent"
            />
          )}
          {canScrollRight && (
            <div
              aria-hidden="true"
              className="hidden sm:block pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-[#111318] to-transparent"
            />
          )}
        </div>
      )}
    </section>
  );
}
