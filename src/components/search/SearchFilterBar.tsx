import React from 'react';
import { Calendar, Check, Monitor, RotateCcw, SlidersHorizontal, Star } from 'lucide-react';
import {
  countActiveFilters,
  type ImdbRangeValue,
  type QualityOption,
  type SearchFilterState,
  type YearFilterValue,
} from '../../utils/searchFilters';

interface SearchFilterBarProps {
  filters: SearchFilterState;
  onChange: (next: SearchFilterState) => void;
  onReset: () => void;
  enrichingProgress?: { completed: number; total: number } | null;
}

const YEAR_OPTIONS: Array<{ value: YearFilterValue; label: string }> = [
  { value: 'all', label: 'Semua' },
  { value: '2026', label: '2026' },
  { value: '2025', label: '2025' },
  { value: '2024', label: '2024' },
  { value: '2020-2023', label: '2020–2023' },
  { value: 'classic', label: '< 2020' },
];

const QUALITY_OPTIONS: Array<{ value: QualityOption; label: string }> = [
  { value: '4K', label: '4K' },
  { value: 'HD', label: 'HD' },
];

const IMDB_OPTIONS: Array<{ value: ImdbRangeValue; label: string }> = [
  { value: 'all', label: 'Semua' },
  { value: '8+', label: '8.0+' },
  { value: '7-7.9', label: '7.0 – 7.9' },
  { value: '6-6.9', label: '6.0 – 6.9' },
  { value: 'under-6', label: '< 6.0' },
];

export function SearchFilterBar({
  filters,
  onChange,
  onReset,
  enrichingProgress,
}: SearchFilterBarProps) {
  const activeCount = countActiveFilters(filters);

  const handleSelectYear = (value: YearFilterValue) => {
    const nextYear: YearFilterValue =
      value !== 'all' && filters.year === value ? 'all' : value;
    onChange({ ...filters, year: nextYear });
  };

  const handleToggleQuality = (quality: QualityOption) => {
    const exists = filters.qualities.includes(quality);
    const nextQualities = exists
      ? filters.qualities.filter((q) => q !== quality)
      : [...filters.qualities, quality];
    onChange({ ...filters, qualities: nextQualities });
  };

  const handleSelectImdb = (value: ImdbRangeValue) => {
    const nextRange: ImdbRangeValue =
      value !== 'all' && filters.imdbRange === value ? 'all' : value;
    onChange({ ...filters, imdbRange: nextRange });
  };

  return (
    <section
      aria-label="Filter hasil pencarian"
      className="rounded-2xl border border-white/[0.08] bg-[#191C22] p-4 sm:p-5 space-y-4 mui-elevation-1"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-[#C4C6D0]">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#A8C7FA]" aria-hidden="true" />
          <span>Saring Hasil</span>
          {activeCount > 0 && (
            <>
              <span className="text-[#8E9099]" aria-hidden="true">
                ·
              </span>
              <span className="text-[#A8C7FA] tabular-nums">{activeCount} filter aktif</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          {enrichingProgress && enrichingProgress.total > 0 && (
            <span className="text-xs text-[#8E9099] tabular-nums">
              Memeriksa detail provider ({enrichingProgress.completed}/{enrichingProgress.total})...
            </span>
          )}

          {activeCount > 0 && (
            <button
              type="button"
              onClick={onReset}
              className="min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-full text-[#A8C7FA] hover:text-[#D3E3FD] hover:bg-white/[0.05] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA]"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset filter</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Chip Groups */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_auto_1.2fr] gap-4 lg:gap-6 items-start">
        {/* Year Chips */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#8E9099]">
            <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Tahun</span>
          </div>
          <div
            role="group"
            aria-label="Filter tahun rilis"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          >
            {YEAR_OPTIONS.map((option) => {
              const isSelected = filters.year === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelectYear(option.value)}
                  className={`min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-full transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] ${
                    isSelected
                      ? 'bg-[#004A77] text-[#C2E7FF] border border-[#A8C7FA]/50'
                      : 'bg-[#1D2026] text-[#C4C6D0] border border-[#44474F]/70 hover:text-[#E2E2E9] hover:bg-[#272B33]'
                  }`}
                >
                  {isSelected && option.value !== 'all' && (
                    <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Quality Chips (4K, HD) */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#8E9099]">
            <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Kualitas</span>
          </div>
          <div
            role="group"
            aria-label="Filter kualitas video"
            className="flex items-center gap-1.5"
          >
            <button
              type="button"
              aria-pressed={filters.qualities.length === 0}
              onClick={() => onChange({ ...filters, qualities: [] })}
              className={`min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-full transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] ${
                filters.qualities.length === 0
                  ? 'bg-[#004A77] text-[#C2E7FF] border border-[#A8C7FA]/50'
                  : 'bg-[#1D2026] text-[#C4C6D0] border border-[#44474F]/70 hover:text-[#E2E2E9] hover:bg-[#272B33]'
              }`}
            >
              <span>Semua</span>
            </button>

            {QUALITY_OPTIONS.map((option) => {
              const isSelected = filters.qualities.includes(option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleToggleQuality(option.value)}
                  className={`min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-full transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] ${
                    isSelected
                      ? 'bg-[#004A77] text-[#C2E7FF] border border-[#A8C7FA]/50'
                      : 'bg-[#1D2026] text-[#C4C6D0] border border-[#44474F]/70 hover:text-[#E2E2E9] hover:bg-[#272B33]'
                  }`}
                >
                  {isSelected && (
                    <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* IMDb Rating Range Chips */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#8E9099]">
            <Star className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Rating IMDb</span>
          </div>
          <div
            role="group"
            aria-label="Filter rentang rating IMDb"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          >
            {IMDB_OPTIONS.map((option) => {
              const isSelected = filters.imdbRange === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelectImdb(option.value)}
                  className={`min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-full transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] ${
                    isSelected
                      ? 'bg-[#004A77] text-[#C2E7FF] border border-[#A8C7FA]/50'
                      : 'bg-[#1D2026] text-[#C4C6D0] border border-[#44474F]/70 hover:text-[#E2E2E9] hover:bg-[#272B33]'
                  }`}
                >
                  {isSelected && option.value !== 'all' && (
                    <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
