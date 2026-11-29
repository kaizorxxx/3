import React, { useState } from 'react';
import { Download, Film, Play, RefreshCw, Trash2 } from 'lucide-react';
import { EmptyState } from '../components/states/StateViews';
import { providerAdapter } from '../services/providerAdapter';
import { buildStreamDownloadUrl, isStreamDownloadable } from '../services/playback';
import type { AppRoute, DownloadItem, ProviderSummary } from '../types/valora';

interface DownloadsPageProps {
  downloads: DownloadItem[];
  providers: ProviderSummary[];
  activeProviderId: string;
  onSelectProvider: (providerId: string) => void;
  onRemoveDownload: (id: string) => void;
  onClearDownloads: () => void;
  onNotify: (message: string) => void;
  onNavigate: (route: AppRoute) => void;
}

function triggerFileDownload(url: string, filename?: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  if (filename) {
    anchor.download = filename;
  }
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export function DownloadsPage({
  downloads,
  providers,
  activeProviderId,
  onSelectProvider,
  onRemoveDownload,
  onClearDownloads,
  onNotify,
  onNavigate,
}: DownloadsPageProps) {
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const handleRedownload = async (item: DownloadItem) => {
    setResolvingId(item.id);
    try {
      // Refresh stream token from provider so expired 2-hour relay links stay downloadable
      const res = await providerAdapter.getStreams({
        provider: item.provider,
        link: item.playLink,
        contentLink: item.contentLink,
        type: item.type,
      });

      const matching =
        res.streams.find(
          (s) =>
            isStreamDownloadable(s) &&
            s.server === item.server &&
            (s.quality || '') === (item.quality || '')
        ) || res.streams.find((s) => isStreamDownloadable(s));

      if (matching) {
        const freshUrl = buildStreamDownloadUrl(matching, item.title, item.episodeTitle);
        triggerFileDownload(freshUrl);
        onNotify(`Mengunduh ${item.title}...`);
      } else {
        onNotify('Provider tidak mengembalikan link file langsung yang bisa diunduh saat ini.');
      }
    } catch {
      if (item.downloadUrl) {
        triggerFileDownload(item.downloadUrl);
        onNotify(`Mencoba mengunduh ulang ${item.title}...`);
      } else {
        onNotify('Gagal mengambil link unduhan dari provider.');
      }
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-white/[0.07]">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#ECEFF4]">
            Download
          </h1>
          <p className="text-sm text-[#6E7788]">
            Daftar file video yang diunduh dari provider yang menyediakan stream langsung (MP4/MKV).
            {downloads.length > 0 && (
              <>
                <span className="mx-2" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-[#A6AEBE]">{downloads.length} tersimpan</span>
              </>
            )}
          </p>
        </div>

        {downloads.length > 0 && (
          <button
            type="button"
            onClick={onClearDownloads}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#161A22] border border-white/[0.08] text-[#ECEFF4] hover:bg-[#1E232E] hover:text-[#FFB4AB] transition-colors self-start sm:self-auto cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Bersihkan Semua</span>
          </button>
        )}
      </div>

      {/* Saved Downloads List */}
      {downloads.length === 0 ? (
        <EmptyState
          title="Belum ada unduhan"
          description="Buka film atau serial dari provider yang menyediakan file langsung (MP4/MKV), lalu tekan tombol Unduh di halaman pemutar untuk menyimpan video ke perangkat."
          actionLabel="Jelajahi Katalog"
          onAction={() => onNavigate({ view: 'home' })}
        />
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {downloads.map((item) => {
            const isResolving = resolvingId === item.id;
            return (
              <div
                key={item.id}
                className="rounded-xl bg-[#11141A] border border-white/[0.07] hover:border-white/[0.12] transition-colors p-4 flex items-center gap-4"
              >
                <div className="w-16 h-24 rounded-lg bg-[#161A22] border border-white/[0.06] overflow-hidden shrink-0 flex items-center justify-center">
                  {item.image ? (
                    <img
                      src={item.image}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Film className="w-5 h-5 text-[#6E7788]" aria-hidden="true" />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-[#ECEFF4] truncate">
                      {item.title}
                    </p>
                    {item.episodeTitle && (
                      <p className="text-xs text-[#A6AEBE] truncate">{item.episodeTitle}</p>
                    )}
                    <p className="text-xs text-[#6E7788] truncate">
                      {item.server}
                      {item.quality ? ` · ${item.quality}` : ''}
                      {item.format ? ` · ${item.format}` : ''}
                      {` · ${item.provider}`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isResolving}
                      onClick={() => void handleRedownload(item)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#A8C7FA] text-[#06244F] hover:bg-[#CBE3FF] disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      {isResolving ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{isResolving ? 'Menyiapkan...' : 'Unduh'}</span>
                    </button>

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
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#161A22] border border-white/[0.08] text-[#ECEFF4] hover:bg-[#1E232E] transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Putar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveDownload(item.id)}
                      aria-label={`Hapus ${item.title} dari daftar unduhan`}
                      className="p-2 rounded-lg text-[#6E7788] hover:text-[#FFB4AB] hover:bg-white/[0.05] transition-colors cursor-pointer ml-auto"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Quick Switch to Providers for Direct Downloads */}
      {providers.length > 0 && (
        <section className="space-y-3 pt-4 border-t border-white/[0.07]">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-[#ECEFF4]">
              Cari Sumber Unduhan dari Provider
            </h2>
            <p className="text-xs text-[#6E7788]">
              Pilih provider untuk menelusuri judul yang menyediakan file video langsung (MP4/MKV).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {providers.map((p) => {
              const active = p.id === activeProviderId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelectProvider(p.id);
                    onNavigate({ view: 'home' });
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#163052] text-[#CBE3FF] border-[#A8C7FA]/35'
                      : 'bg-[#11141A] text-[#A6AEBE] border-white/[0.08] hover:bg-[#1E232E] hover:text-[#ECEFF4]'
                  }`}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
