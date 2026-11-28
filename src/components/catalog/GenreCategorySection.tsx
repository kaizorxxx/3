import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  Compass,
  Crown,
  Eye,
  Film,
  Flame,
  Ghost,
  Heart,
  Landmark,
  Music,
  Rocket,
  Search,
  Shield,
  ShieldAlert,
  Smile,
  Sun,
  Swords,
  Trophy,
  User,
  Users,
} from 'lucide-react';
import type { CatalogItem } from '../../types/valora';

interface GenreCategorySectionProps {
  genres: CatalogItem[];
  providerName: string;
  activeFilter?: string;
  loading: boolean;
  onSelectGenre: (genre: CatalogItem) => void;
  onViewAllCatalog: () => void;
}

interface GenreMeta {
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  tagline: string;
}

const DEFAULT_VISIBLE_COUNT = 8;

function resolveGenreMeta(title: string): GenreMeta {
  const normalized = title.trim().toLowerCase();

  if (normalized.includes('action') || normalized.includes('aksi')) {
    return { icon: Flame, tagline: 'Laga & adrenalin' };
  }
  if (normalized.includes('fight') || normalized.includes('martial')) {
    return { icon: Swords, tagline: 'Bela diri & duel' };
  }
  if (normalized.includes('adventure') || normalized.includes('petualangan')) {
    return { icon: Compass, tagline: 'Ekspedisi & eksplorasi' };
  }
  if (normalized.includes('anim')) {
    return { icon: Clapperboard, tagline: 'Animasi & kartun' };
  }
  if (normalized.includes('bio')) {
    return { icon: User, tagline: 'Kisah tokoh nyata' };
  }
  if (normalized.includes('comedy') || normalized.includes('komedi')) {
    return { icon: Smile, tagline: 'Ringan & menghibur' };
  }
  if (normalized.includes('crime') || normalized.includes('kriminal')) {
    return { icon: ShieldAlert, tagline: 'Investigasi & kriminal' };
  }
  if (normalized.includes('doc')) {
    return { icon: BookOpen, tagline: 'Fakta & dokumenter' };
  }
  if (normalized.includes('drama')) {
    return { icon: Film, tagline: 'Cerita mendalam' };
  }
  if (normalized.includes('family') || normalized.includes('keluarga')) {
    return { icon: Users, tagline: 'Tontonan keluarga' };
  }
  if (normalized.includes('fantasy') || normalized.includes('fantasi')) {
    return { icon: Crown, tagline: 'Dunia imajinatif' };
  }
  if (normalized.includes('hist') || normalized.includes('sejarah')) {
    return { icon: Landmark, tagline: 'Era & peristiwa klasik' };
  }
  if (normalized.includes('horror') || normalized.includes('horor')) {
    return { icon: Ghost, tagline: 'Mencekam & supranatural' };
  }
  if (normalized.includes('music') || normalized.includes('musik')) {
    return { icon: Music, tagline: 'Musikal & konser' };
  }
  if (normalized.includes('mystery') || normalized.includes('misteri')) {
    return { icon: Search, tagline: 'Teka-teki & rahasia' };
  }
  if (normalized.includes('roman')) {
    return { icon: Heart, tagline: 'Romansa & kisah cinta' };
  }
  if (normalized.includes('sci') || normalized.includes('fiksi ilmiah')) {
    return { icon: Rocket, tagline: 'Sains & futuristik' };
  }
  if (normalized.includes('sport') || normalized.includes('olahraga')) {
    return { icon: Trophy, tagline: 'Kompetisi & olahraga' };
  }
  if (normalized.includes('thriller') || normalized.includes('suspense')) {
    return { icon: Eye, tagline: 'Tegang & penuh kejutan' };
  }
  if (normalized.includes('war') || normalized.includes('perang')) {
    return { icon: Shield, tagline: 'Strategi & peperangan' };
  }
  if (normalized.includes('western')) {
    return { icon: Sun, tagline: 'Klasik frontier' };
  }

  return { icon: Film, tagline: 'Koleksi pilihan' };
}

export function GenreCategorySection({
  genres,
  providerName,
  activeFilter,
  loading,
  onSelectGenre,
  onViewAllCatalog,
}: GenreCategorySectionProps) {
  const [expanded, setExpanded] = useState(false);

  const hasOverflow = genres.length > DEFAULT_VISIBLE_COUNT;

  const visibleGenres = useMemo(() => {
    if (expanded || !hasOverflow) return genres;
    const baseSlice = genres.slice(0, DEFAULT_VISIBLE_COUNT);
    if (!activeFilter) return baseSlice;

    // Keep currently active genre visible even when collapsed
    const activeIndex = genres.findIndex((g) => g.filter === activeFilter);
    if (activeIndex >= DEFAULT_VISIBLE_COUNT) {
      return [...baseSlice.slice(0, DEFAULT_VISIBLE_COUNT - 1), genres[activeIndex]];
    }
    return baseSlice;
  }, [genres, expanded, hasOverflow, activeFilter]);

  if (!loading && genres.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="genre-categories-heading" className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h2
            id="genre-categories-heading"
            className="font-display text-lg sm:text-xl font-semibold tracking-tight text-[#E2E2E9]"
          >
            Kategori Genre
          </h2>
          <p className="text-xs text-[#8E9099] truncate">
            {loading && genres.length === 0 ? (
              <span>Memuat daftar genre...</span>
            ) : (
              <>
                <span className="tabular-nums">{genres.length} genre tersedia</span>
                <span className="mx-1.5" aria-hidden="true">
                  ·
                </span>
                <span className="text-[#C4C6D0]">{providerName}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasOverflow && !loading && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-full bg-[#1D2026] text-[#C4C6D0] border border-[#44474F]/70 hover:text-[#E2E2E9] hover:bg-[#272B33] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] cursor-pointer"
            >
              {expanded ? (
                <>
                  <span>Ringkas</span>
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                </>
              ) : (
                <>
                  <span>Semua genre ({genres.length})</span>
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onViewAllCatalog}
            className="min-h-[40px] px-2 text-xs font-medium text-[#A8C7FA] hover:text-[#D3E3FD] transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] rounded-lg cursor-pointer"
          >
            <span>Lihat katalog</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Loading Skeleton or Genre Cards Grid */}
      {loading && genres.length === 0 ? (
        <div
          aria-busy="true"
          aria-label="Memuat kategori genre"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3"
        >
          {Array.from({ length: DEFAULT_VISIBLE_COUNT }).map((_, idx) => (
            <div
              key={idx}
              className="h-[68px] rounded-2xl bg-[#191C22] border border-white/[0.06] px-4 flex items-center gap-3 animate-pulse"
            >
              <div className="w-10 h-10 rounded-xl bg-[#272B33] shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-2/3 rounded bg-[#272B33]" />
                <div className="h-2.5 w-4/5 rounded bg-[#1D2026]" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div
          role="group"
          aria-label="Pilih genre film"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3"
        >
          {visibleGenres.map((genre) => {
            const isActive = activeFilter === genre.filter;
            const { icon: Icon, tagline } = resolveGenreMeta(genre.title);

            return (
              <button
                key={`${genre.title}-${genre.filter}`}
                type="button"
                aria-pressed={isActive}
                onClick={() => onSelectGenre(genre)}
                className={`group min-h-[64px] w-full rounded-2xl px-3.5 py-3 text-left flex items-center gap-3 transition-all duration-150 ease-out active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] cursor-pointer ${
                  isActive
                    ? 'bg-[#004A77]/75 border border-[#A8C7FA]/50 text-[#C2E7FF] mui-elevation-1'
                    : 'bg-[#191C22] border border-white/[0.08] text-[#E2E2E9] hover:bg-[#1D2026] hover:border-white/[0.15]'
                }`}
              >
                <span
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                    isActive
                      ? 'bg-[#A8C7FA]/20 text-[#C2E7FF]'
                      : 'bg-[#272B33] text-[#A8C7FA] group-hover:bg-[#32363F]'
                  }`}
                >
                  <Icon className="w-[18px] h-[18px]" aria-hidden={true} />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium leading-snug truncate">
                    {genre.title}
                  </span>
                  <span
                    className={`block text-xs leading-snug truncate mt-0.5 ${
                      isActive ? 'text-[#C2E7FF]/80' : 'text-[#8E9099]'
                    }`}
                  >
                    {isActive ? 'Genre aktif' : tagline}
                  </span>
                </span>

                <span className="shrink-0">
                  {isActive ? (
                    <Check
                      className="w-4 h-4 text-[#C2E7FF]"
                      aria-hidden="true"
                    />
                  ) : (
                    <ChevronRight
                      className="w-4 h-4 text-[#8E9099] group-hover:text-[#A8C7FA] group-hover:translate-x-0.5 transition-transform duration-150"
                      aria-hidden="true"
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
