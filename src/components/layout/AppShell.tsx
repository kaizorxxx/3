import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Cast,
  Check,
  Clock,
  Download,
  Home,
  Menu,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { FloatingNav, type FloatingNavItem } from '../ui/floating-nav';
import type {
  AppRoute,
  ProviderHistoryItem,
  ProviderSummary,
} from '../../types/valora';

interface AppShellProps {
  route: AppRoute;
  onNavigate: (route: AppRoute) => void;
  providers: ProviderSummary[];
  activeProviderId: string;
  providerHistory: ProviderHistoryItem[];
  onSelectProvider: (providerId: string) => void;
  onRemoveProviderHistory: (providerId: string) => void;
  onClearProviderHistory: () => void;
  downloadCount: number;
  toastMessage: string | null;
  onDismissToast: () => void;
  children: React.ReactNode;
}

const DOCK_ROUTES: Record<string, AppRoute> = {
  home: { view: 'home' },
  search: { view: 'search' },
  mylist: { view: 'mylist' },
  downloads: { view: 'downloads' },
};

function formatRelativeUsed(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} jam lalu`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} hr lalu`;
}

export function AppShell({
  route,
  onNavigate,
  providers,
  activeProviderId,
  providerHistory,
  onSelectProvider,
  onRemoveProviderHistory,
  onClearProviderHistory,
  downloadCount,
  toastMessage,
  onDismissToast,
  children,
}: AppShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const handleChooseProvider = (providerId: string) => {
    onSelectProvider(providerId);
    setDrawerOpen(false);
  };

  const dockItems = useMemo<FloatingNavItem[]>(
    () => [
      { id: 'home', icon: <Home size={20} aria-hidden="true" />, label: 'Home' },
      { id: 'search', icon: <Search size={20} aria-hidden="true" />, label: 'Search' },
      { id: 'mylist', icon: <Bookmark size={20} aria-hidden="true" />, label: 'Watchlist' },
      {
        id: 'downloads',
        icon: <Download size={20} aria-hidden="true" />,
        label: 'Download',
        badgeCount: downloadCount,
      },
    ],
    [downloadCount]
  );

  const activeDockId: string | null =
    route.view === 'home' || route.view === 'catalog'
      ? 'home'
      : route.view === 'search'
        ? 'search'
        : route.view === 'mylist'
          ? 'mylist'
          : route.view === 'downloads'
            ? 'downloads'
            : null;

  const isSettingsActive = route.view === 'settings';

  return (
    <div className="min-h-screen flex flex-col bg-[#111318] text-[#E2E2E9]">
      {/* Borderless Top Corner Icons (No Header Bar, No Divider Line, No Brand Text) */}
      <div className="w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-1 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Riwayat provider"
          aria-expanded={drawerOpen}
          className="w-11 h-11 rounded-full flex items-center justify-center text-[#C4C6D0] hover:text-[#E2E2E9] hover:bg-white/[0.08] transition-colors cursor-pointer"
        >
          <Menu className="w-5 h-5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() =>
            onNavigate(isSettingsActive ? { view: 'home' } : { view: 'settings' })
          }
          aria-label="Pengaturan"
          aria-pressed={isSettingsActive}
          className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
            isSettingsActive
              ? 'bg-[#004A77] text-[#C2E7FF]'
              : 'text-[#C4C6D0] hover:text-[#E2E2E9] hover:bg-white/[0.08]'
          }`}
        >
          <Settings className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pt-3 pb-28">
        {children}
      </main>

      {/* Material 3 Navigation Drawer — Provider Usage History & Switcher */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Riwayat provider"
        >
          <button
            type="button"
            aria-label="Tutup panel riwayat provider"
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs cursor-pointer"
          />

          <aside className="relative z-10 w-[86vw] max-w-[340px] h-full bg-[#191C22] border-r border-white/[0.08] rounded-r-3xl mui-elevation-3 flex flex-col overflow-hidden">
            <div className="px-5 pt-5 pb-4 flex items-center justify-between border-b border-white/[0.08]">
              <h2 className="font-display text-base font-semibold text-[#E2E2E9]">
                Riwayat Provider
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Tutup"
                className="w-10 h-10 rounded-full flex items-center justify-center text-[#C4C6D0] hover:text-[#E2E2E9] hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
              {/* Cast Receiver Mode Shortcut for TV / Laptop / Second Screen */}
              <section>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onNavigate({ view: 'cast-receiver' });
                  }}
                  className={`w-full px-3.5 py-3 rounded-2xl text-left flex items-center gap-3 transition-colors cursor-pointer ${
                    route.view === 'cast-receiver'
                      ? 'bg-[#004A77] text-[#C2E7FF]'
                      : 'bg-[#1D2026] border border-white/[0.08] text-[#E2E2E9] hover:bg-[#272B33]'
                  }`}
                >
                  <span
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      route.view === 'cast-receiver'
                        ? 'bg-[#A8C7FA]/20 text-[#C2E7FF]'
                        : 'bg-[#272B33] text-[#A8C7FA]'
                    }`}
                  >
                    <Cast className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium truncate">
                      Mode Layar Penerima
                    </span>
                    <span
                      className={`block text-[11px] truncate ${
                        route.view === 'cast-receiver' ? 'text-[#C2E7FF]/80' : 'text-[#8E9099]'
                      }`}
                    >
                      Terima transmisi di TV, laptop, atau PC ini
                    </span>
                  </span>
                </button>
              </section>

              {/* Recently Used Providers History */}
              <section className="space-y-2.5">
                <div className="px-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-[#8E9099] inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Terakhir Dipakai ({providerHistory.length})</span>
                  </span>
                  {providerHistory.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearProviderHistory}
                      className="text-xs text-[#8E9099] hover:text-[#FFB4AB] transition-colors cursor-pointer"
                    >
                      Bersihkan
                    </button>
                  )}
                </div>

                {providerHistory.length === 0 ? (
                  <p className="px-2 py-3 text-xs text-[#8E9099] leading-relaxed">
                    Belum ada riwayat provider. Pilih provider di bawah dan riwayat pemakaian akan tersimpan otomatis.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {providerHistory.map((item) => {
                      const isActive = item.id === activeProviderId;
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center rounded-2xl transition-colors ${
                            isActive
                              ? 'bg-[#004A77] text-[#C2E7FF]'
                              : 'hover:bg-[#272B33] text-[#E2E2E9]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleChooseProvider(item.id)}
                            className="flex-1 min-w-0 px-3.5 py-2.5 text-left flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium truncate">{item.name}</p>
                              <p
                                className={`text-[11px] tabular-nums ${
                                  isActive ? 'text-[#C2E7FF]/80' : 'text-[#8E9099]'
                                }`}
                              >
                                {formatRelativeUsed(item.lastUsedAt)}
                              </p>
                            </div>
                            {isActive && (
                              <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                            )}
                          </button>

                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => onRemoveProviderHistory(item.id)}
                              aria-label={`Hapus ${item.name} dari riwayat`}
                              className="p-2.5 mr-1 rounded-full text-[#8E9099] hover:text-[#FFB4AB] transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* All Active Providers Quick Switch */}
              {providers.length > 0 && (
                <section className="space-y-2.5 pt-4 border-t border-white/[0.08]">
                  <p className="px-2 text-xs font-medium text-[#8E9099]">
                    Semua Provider Aktif ({providers.length})
                  </p>
                  <div className="space-y-1">
                    {providers.map((provider) => {
                      const isActive = provider.id === activeProviderId;
                      return (
                        <button
                          key={provider.id}
                          type="button"
                          onClick={() => handleChooseProvider(provider.id)}
                          className={`w-full px-3.5 py-2.5 rounded-2xl text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-[#004A77] text-[#C2E7FF]'
                              : 'text-[#C4C6D0] hover:bg-[#272B33] hover:text-[#E2E2E9]'
                          }`}
                        >
                          <span className="text-sm font-medium truncate">{provider.name}</span>
                          {isActive && (
                            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Spring-Animated Floating Navigation Dock (4 Items: Home, Search, Watchlist, Download) */}
      <FloatingNav
        items={dockItems}
        activeId={activeDockId}
        onSelect={(id) => {
          const target = DOCK_ROUTES[id];
          if (target) onNavigate(target);
        }}
      />

      {/* Material 3 Snackbar Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 right-4 sm:right-6 z-50 max-w-sm bg-[#E2E2E9] text-[#191C22] text-sm font-medium px-4 py-3 rounded-xl mui-elevation-3 flex items-center gap-3"
        >
          <span className="flex-1">{toastMessage}</span>
          <button
            type="button"
            onClick={onDismissToast}
            aria-label="Tutup notifikasi"
            className="text-[#44474F] hover:text-[#111318] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
