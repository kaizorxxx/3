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
      className="rounded-2xl border border-white/[0.07] bg-[#11141A] p-4 sm:p-5 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
        <div className="flex items-center gap-2 text-xs font-medium text-[#A6AEBE]">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#A8C7FA]" aria-hidden="true" />
          <span>Saring Hasil</span>
          {activeCount > 0 && (
            <>
              <span className="text-[#6E7788]" aria-hidden="true">
                ·
              </span>
              <span className="text-[#A8C7FA] tabular-nums">{activeCount} filter aktif</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          {enrichingProgress && enrichingProgress.total > 0 && (
            <span className="text-xs text-[#6E7788] tabular-nums">
              Memeriksa detail provider ({enrichingProgress.completed}/{enrichingProgress.total})...
            </span>
          )}

          {activeCount > 0 && (
            <button
              type="button"
              onClick={onReset}
              className="h-8 px-2.5 text-xs font-medium rounded-lg text-[#A8C7FA] hover:text-[#CBE3FF] hover:bg-white/[0.05] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA]"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset filter</span>
            </button>
          )}
        </div>
      </div>

      {/* Segmented Filter Groups */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_auto_1.2fr] gap-4 lg:gap-6 items-start">
        {/* Year */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#6E7788]">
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
                  className={`h-9 px-3 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] ${
                    isSelected
                      ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/35'
                      : 'bg-[#161A22] text-[#A6AEBE] border border-white/[0.07] hover:text-[#ECEFF4] hover:bg-[#1E232E]'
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

        {/* Quality (4K, HD) */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#6E7788]">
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
              className={`h-9 px-3 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] ${
                filters.qualities.length === 0
                  ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/35'
                  : 'bg-[#161A22] text-[#A6AEBE] border border-white/[0.07] hover:text-[#ECEFF4] hover:bg-[#1E232E]'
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
                  className={`h-9 px-3 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] ${
                    isSelected
                      ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/35'
                      : 'bg-[#161A22] text-[#A6AEBE] border border-white/[0.07] hover:text-[#ECEFF4] hover:bg-[#1E232E]'
                  }`}
                >
                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* IMDb Rating Range */}
        <div className="space-y-2 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#6E7788]">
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
                  className={`h-9 px-3 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C7FA] ${
                    isSelected
                      ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/35'
                      : 'bg-[#161A22] text-[#A6AEBE] border border-white/[0.07] hover:text-[#ECEFF4] hover:bg-[#1E232E]'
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
