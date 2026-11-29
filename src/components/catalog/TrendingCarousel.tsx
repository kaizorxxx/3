import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Film, RefreshCw } from 'lucide-react';
import type { Post } from '../../types/valora';

interface TrendingCarouselProps {
  posts: Post[];
  providerName: string;
  sectionLabel?: string;
  loading: boolean;
  error: string | null;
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
      className="group shrink-0 snap-start w-[152px] sm:w-[172px] md:w-[184px] text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] rounded-xl cursor-pointer"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-[#11141A] border border-white/[0.07] group-hover:border-white/[0.16] transition-all duration-150 ease-out group-hover:-translate-y-0.5">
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
          <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-b from-[#161A22] to-[#11141A]">
            <Film className="w-6 h-6 text-[#6E7788] mb-2.5" aria-hidden="true" />
            <span className="text-xs text-[#A6AEBE] line-clamp-3 leading-snug">
              {post.title}
            </span>
          </div>
        )}

        {/* Measured bottom scrim for rank legibility */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#0B0D11]/92 via-[#0B0D11]/35 to-transparent"
        />

        <span
          aria-label={`Peringkat ${rank}`}
          className="pointer-events-none absolute bottom-2.5 left-3 font-mono text-xl font-semibold leading-none tracking-tight tabular-nums text-[#ECEFF4]/95 drop-shadow-[0_2px_8px_rgba(0,0,0,0.75)]"
        >
          {formattedRank}
        </span>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[#A8C7FA]/0 group-hover:bg-[#A8C7FA]/[0.04] transition-colors duration-150"
        />
      </div>

      <div className="mt-2.5 px-0.5 space-y-0.5">
        <h3 className="text-[13px] font-medium text-[#ECEFF4] leading-snug line-clamp-2 group-hover:text-[#A8C7FA] transition-colors">
          {post.title}
        </h3>
        <p className="text-xs text-[#6E7788] truncate">{providerName}</p>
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

  if (!loading && !error && posts.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="trending-now-heading" className="space-y-4">
      {/* Header Row */}
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <h2
            id="trending-now-heading"
            className="font-display text-base sm:text-lg font-semibold tracking-tight text-[#ECEFF4]"
          >
            Trending Now
          </h2>
          <p className="text-xs text-[#6E7788] truncate">
            <span>{sectionLabel || 'Populer & Rilisan Terbaru'}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="text-[#A6AEBE]">{providerName}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!loading && !error && posts.length > 0 && (
            <div className="hidden sm:flex items-center gap-1">
              <button
                type="button"
                onClick={() => scrollByViewport(-1)}
                disabled={!canScrollLeft}
                aria-label="Geser Trending Now ke kiri"
                className="w-8 h-8 rounded-lg bg-[#11141A] border border-white/[0.08] text-[#ECEFF4] hover:bg-[#161A22] hover:border-white/[0.15] disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => scrollByViewport(1)}
                disabled={!canScrollRight}
                aria-label="Geser Trending Now ke kanan"
                className="w-8 h-8 rounded-lg bg-[#11141A] border border-white/[0.08] text-[#ECEFF4] hover:bg-[#161A22] hover:border-white/[0.15] disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onViewAll}
            className="h-8 px-2.5 text-xs font-medium text-[#A8C7FA] hover:text-[#CBE3FF] hover:bg-white/[0.04] rounded-lg transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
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
              className="shrink-0 w-[152px] sm:w-[172px] md:w-[184px] space-y-2.5 animate-pulse"
            >
              <div className="aspect-[2/3] w-full rounded-xl bg-[#161A22] border border-white/[0.05]" />
              <div className="h-3.5 w-4/5 rounded-md bg-[#161A22]" />
              <div className="h-3 w-1/2 rounded-md bg-[#11141A]" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl border border-white/[0.07] bg-[#11141A] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs sm:text-sm text-[#A6AEBE]">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#1E232E] text-[#ECEFF4] hover:bg-[#272D3B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Coba lagi</span>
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
            className="flex gap-4 overflow-x-auto no-scrollbar snap-x snap-mandatory scroll-smooth pb-2 pt-1 -mx-1 px-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA]/60 rounded-xl"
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
              className="hidden sm:block pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-[#0B0D11] to-transparent"
            />
          )}
          {canScrollRight && (
            <div
              aria-hidden="true"
              className="hidden sm:block pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-[#0B0D11] to-transparent"
            />
          )}
        </div>
      )}
    </section>
  );
}
