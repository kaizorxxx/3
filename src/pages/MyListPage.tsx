import React from 'react';
import { Play, Trash2 } from 'lucide-react';
import { MoviePosterCard } from '../components/catalog/MoviePosterCard';
import { EmptyState } from '../components/states/StateViews';
import { formatTime } from '../services/playback';
import type {
  AppRoute,
  ContinueWatchingItem,
  WatchlistItem,
} from '../types/valora';

interface MyListPageProps {
  watchlist: WatchlistItem[];
  continueWatching: ContinueWatchingItem[];
  onRemoveWatchlist: (id: string) => void;
  onRemoveContinue: (id: string) => void;
  onNavigate: (route: AppRoute) => void;
}

export function MyListPage({
  watchlist,
  continueWatching,
  onRemoveWatchlist,
  onRemoveContinue,
  onNavigate,
}: MyListPageProps) {
  return (
    <div className="space-y-12">
      <div className="pb-6 border-b border-white/[0.08] space-y-1">
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#E2E2E9]">
          Watchlist
        </h1>
        <p className="text-sm text-[#8E9099]">
          Daftar tontonan dan riwayat pemutaran disimpan secara lokal pada browser perangkat ini.
        </p>
      </div>

      {/* Continue Watching Section */}
      <section className="space-y-4">
        <h2 className="font-display text-lg font-semibold text-[#E2E2E9]">
          Lanjutkan Menonton ({continueWatching.length})
        </h2>

        {continueWatching.length === 0 ? (
          <EmptyState
            title="Belum ada riwayat tontonan"
            description="Posisi pemutaran akan tersimpan otomatis setelah video benar-benar mulai diputar."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {continueWatching.map((item) => {
              const pct =
                item.durationSeconds > 0
                  ? Math.min(100, Math.round((item.positionSeconds / item.durationSeconds) * 100))
                  : 0;
              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 overflow-hidden flex items-stretch transition-colors hover:bg-[#1D2026]"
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
                    className="flex-1 flex items-center gap-3.5 p-3.5 text-left transition-colors min-w-0 cursor-pointer"
                  >
                    <div className="w-14 h-20 rounded-xl bg-[#272B33] overflow-hidden shrink-0 flex items-center justify-center">
                      {item.image ? (
                        <img
                          src={item.image}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Play className="w-4 h-4 text-[#8E9099]" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-sm font-medium text-[#E2E2E9] truncate">{item.title}</p>
                      {item.episodeTitle && (
                        <p className="text-xs text-[#C4C6D0] truncate">{item.episodeTitle}</p>
                      )}
                      <p className="text-xs font-mono tabular-nums text-[#8E9099]">
                        {formatTime(item.positionSeconds)} / {formatTime(item.durationSeconds)} · {item.provider}
                      </p>
                      <div className="h-1 w-full bg-[#32363F] rounded-full overflow-hidden mt-1.5">
                        <div className="h-full bg-[#A8C7FA] rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveContinue(item.id)}
                    aria-label={`Hapus ${item.title} dari riwayat`}
                    className="px-3 text-[#8E9099] hover:text-[#FFB4AB] hover:bg-white/[0.04] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Saved Watchlist Section */}
      <section className="space-y-4">
        <h2 className="font-display text-lg font-semibold text-[#E2E2E9]">
          Disimpan ({watchlist.length})
        </h2>

        {watchlist.length === 0 ? (
          <EmptyState
            title="Daftar simpanan masih kosong"
            description="Buka detail film atau serial lalu tekan Simpan ke Daftar Saya agar mudah ditemukan kembali."
            actionLabel="Jelajahi Katalog"
            onAction={() => onNavigate({ view: 'catalog' })}
          />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
            {watchlist.map((item) => (
              <div key={item.id} className="space-y-2">
                <MoviePosterCard
                  post={{
                    title: item.title,
                    link: item.link,
                    image: item.image,
                    provider: item.provider,
                  }}
                  subtitle={item.type ? `${item.type} · ${item.provider}` : item.provider}
                  onSelect={() =>
                    onNavigate({
                      view: 'detail',
                      provider: item.provider,
                      link: item.link,
                      title: item.title,
                      image: item.image,
                    })
                  }
                />
                <button
                  type="button"
                  onClick={() => onRemoveWatchlist(item.id)}
                  className="text-xs text-[#8E9099] hover:text-[#FFB4AB] transition-colors cursor-pointer"
                >
                  Hapus dari daftar
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
