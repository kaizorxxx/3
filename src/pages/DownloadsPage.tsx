import React, { useState } from 'react';
import { Download, Film, Play, RefreshCw, Trash2 } from 'lucide-react';
import { EmptyState } from '../components/states/StateViews';
import { AdapterError, providerAdapter } from '../services/providerAdapter';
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
    } catch (err) {
      if (
        err instanceof AdapterError &&
        (err.code === 'CONTENT_BLOCKED' ||
          err.code === 'CONTENT_NOT_APPROVED' ||
          err.code === 'CONTENT_PENDING_MODERATION')
      ) {
        onNotify(err.message);
        return;
      }
      // Fallback to stored relay URL only for transient network errors (server still enforces live moderation)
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
    <div className="space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#E2E2E9]">
            Download
          </h1>
          <p className="text-sm text-[#8E9099]">
            Daftar file video yang diunduh dari provider yang menyediakan stream langsung (MP4/MKV).
            {downloads.length > 0 && (
              <>
                <span className="mx-2" aria-hidden="true">·</span>
                <span className="tabular-nums">{downloads.length} tersimpan</span>
              </>
            )}
          </p>
        </div>

        {downloads.length > 0 && (
          <button
            type="button"
            onClick={onClearDownloads}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors self-start sm:self-auto cursor-pointer"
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
                className="rounded-2xl bg-[#191C22] border border-white/[0.08] mui-elevation-1 p-4 flex items-center gap-4"
              >
                <div className="w-16 h-24 rounded-xl bg-[#272B33] overflow-hidden shrink-0 flex items-center justify-center">
                  {item.image ? (
                    <img
                      src={item.image}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Film className="w-5 h-5 text-[#8E9099]" aria-hidden="true" />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-[#E2E2E9] truncate">
                      {item.title}
                    </p>
                    {item.episodeTitle && (
                      <p className="text-xs text-[#C4C6D0] truncate">{item.episodeTitle}</p>
                    )}
                    <p className="text-xs text-[#8E9099] truncate">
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
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-full bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD] disabled:opacity-60 transition-colors cursor-pointer"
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
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Putar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveDownload(item.id)}
                      aria-label={`Hapus ${item.title} dari daftar unduhan`}
                      className="p-2 rounded-full text-[#8E9099] hover:text-[#FFB4AB] hover:bg-white/[0.06] transition-colors cursor-pointer ml-auto"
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
        <section className="space-y-3 pt-4 border-t border-white/[0.08]">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-[#E2E2E9]">
              Cari Sumber Unduhan dari Provider
            </h2>
            <p className="text-xs text-[#8E9099]">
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
                  className={`px-3.5 py-2 text-xs font-medium rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#004A77] text-[#C2E7FF]'
                      : 'bg-[#191C22] text-[#C4C6D0] border border-[#44474F]/70 hover:bg-[#272B33] hover:text-[#E2E2E9]'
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
