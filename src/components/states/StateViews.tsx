import React from 'react';
import { AlertCircle, Film, FolderSearch, RefreshCw } from 'lucide-react';
import type { RuntimeStatus } from '../../types/valora';

export function PosterGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div
      aria-busy="true"
      aria-label="Memuat daftar konten"
      className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="space-y-2.5 animate-pulse">
          <div className="aspect-[2/3] w-full rounded-xl bg-[#161A22] border border-white/[0.05]" />
          <div className="h-3.5 w-4/5 rounded-md bg-[#161A22]" />
          <div className="h-3 w-1/2 rounded-md bg-[#11141A]" />
        </div>
      ))}
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div aria-busy="true" aria-label="Memuat detail konten" className="animate-pulse space-y-8">
      <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-8 items-start">
        <div className="aspect-[2/3] w-full max-w-[240px] rounded-xl bg-[#161A22] border border-white/[0.06]" />
        <div className="space-y-4">
          <div className="h-9 w-2/3 rounded-xl bg-[#161A22]" />
          <div className="h-4 w-1/3 rounded-md bg-[#11141A]" />
          <div className="space-y-2 pt-2">
            <div className="h-4 w-full rounded-md bg-[#11141A]" />
            <div className="h-4 w-11/12 rounded-md bg-[#11141A]" />
            <div className="h-4 w-3/4 rounded-md bg-[#11141A]" />
          </div>
          <div className="flex gap-3 pt-4">
            <div className="h-10 w-36 rounded-xl bg-[#161A22]" />
            <div className="h-10 w-36 rounded-xl bg-[#11141A]" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="py-14 px-6 text-center rounded-2xl bg-[#11141A] border border-white/[0.07]">
      <div className="w-11 h-11 rounded-xl bg-[#161A22] border border-white/[0.07] text-[#A8C7FA] mx-auto mb-4 flex items-center justify-center">
        <Film className="w-5 h-5" aria-hidden="true" />
      </div>
      <h2 className="font-display text-base sm:text-lg font-semibold text-[#ECEFF4]">{title}</h2>
      <p className="mt-1.5 text-sm text-[#A6AEBE] max-w-md mx-auto leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 inline-flex items-center gap-2 px-4 h-10 text-xs sm:text-sm font-medium rounded-xl bg-[#1E232E] text-[#ECEFF4] border border-white/[0.08] hover:bg-[#272D3B] transition-colors cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorState({
  title = 'Gagal memuat data',
  message,
  onRetry,
  retrying = false,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <div
      role="alert"
      className="py-12 px-6 rounded-2xl bg-[#1D1215] border border-[#FFB4AB]/20 text-center"
    >
      <div className="w-11 h-11 rounded-xl bg-[#3D171C] text-[#FFB4AB] mx-auto mb-4 flex items-center justify-center">
        <AlertCircle className="w-5 h-5" aria-hidden="true" />
      </div>
      <h2 className="font-display text-base sm:text-lg font-semibold text-[#ECEFF4]">{title}</h2>
      <p className="mt-1.5 text-sm text-[#F2D5D2] max-w-lg mx-auto leading-relaxed">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="mt-5 inline-flex items-center gap-2 px-4 h-10 text-xs sm:text-sm font-semibold rounded-xl bg-[#A8C7FA] text-[#06244F] hover:bg-[#CBE3FF] disabled:opacity-60 transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${retrying ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{retrying ? 'Memuat ulang...' : 'Coba Lagi'}</span>
        </button>
      )}
    </div>
  );
}

export function ProviderSetupNotice({
  runtimeStatus,
  onRefresh,
  refreshing,
}: {
  runtimeStatus: RuntimeStatus | null;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  return (
    <section className="rounded-2xl bg-[#11141A] border border-white/[0.07] p-6 sm:p-8">
      <div className="max-w-2xl">
        <div className="flex items-center gap-2.5 text-xs text-[#A6AEBE] mb-3.5">
          <FolderSearch className="w-4 h-4 text-[#A8C7FA]" aria-hidden="true" />
          <span>Status Runtime Provider</span>
          <span aria-hidden="true">·</span>
          <span className="text-[#ECEFF4]">Menunggu repository provider</span>
        </div>

        <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#ECEFF4] [text-wrap:balance]">
          Repository provider belum terpasang di server
        </h1>

        <p className="mt-2.5 text-sm text-[#A6AEBE] leading-relaxed">
          {runtimeStatus?.message ||
            'Simply tidak menggunakan data film palsu maupun API pengganti. Pasang folder repository provider asli agar katalog, pencarian, metadata, episode, dan stream langsung aktif.'}
        </p>

        <div className="mt-6 pt-5 border-t border-white/[0.07] space-y-3">
          <h2 className="font-display text-sm font-semibold text-[#ECEFF4]">
            Langkah pemasangan provider asli
          </h2>
          <ol className="space-y-2.5 text-sm text-[#A6AEBE] list-decimal list-inside">
            <li>
              Letakkan folder repository provider di direktori proyek sebagai{' '}
              <code className="text-[#ECEFF4] bg-[#161A22] border border-white/[0.08] px-1.5 py-0.5 rounded-md text-xs">
                ./valorafilm-providers
              </code>{' '}
              (atau atur path di variabel{' '}
              <code className="text-[#ECEFF4] bg-[#161A22] border border-white/[0.08] px-1.5 py-0.5 rounded-md text-xs">
                PROVIDERS_DIR
              </code>
              ).
            </li>
            <li>
              Pastikan{' '}
              <code className="text-[#ECEFF4] bg-[#161A22] border border-white/[0.08] px-1.5 py-0.5 rounded-md text-xs">
                manifest.json
              </code>{' '}
              serta folder{' '}
              <code className="text-[#ECEFF4] bg-[#161A22] border border-white/[0.08] px-1.5 py-0.5 rounded-md text-xs">
                dist/
              </code>{' '}
              (atau{' '}
              <code className="text-[#ECEFF4] bg-[#161A22] border border-white/[0.08] px-1.5 py-0.5 rounded-md text-xs">
                providers/
              </code>
              ) tetap utuh tanpa mengubah status provider nonaktif.
            </li>
            <li>
              Klik tombol di bawah untuk memindai ulang manifest secara langsung melalui adapter server.
            </li>
          </ol>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-4 h-10 text-sm font-semibold rounded-xl bg-[#A8C7FA] text-[#06244F] hover:bg-[#CBE3FF] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{refreshing ? 'Memeriksa...' : 'Periksa Ulang Provider'}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
