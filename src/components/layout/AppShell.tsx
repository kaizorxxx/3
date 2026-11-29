import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Cast,
  Check,
  ChevronRight,
  Clock,
  Compass,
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

function getBreadcrumbTrail(route: AppRoute): Array<{ label: string; target?: AppRoute }> {
  switch (route.view) {
    case 'home':
      return [{ label: 'Beranda' }];
    case 'catalog':
      return [
        { label: 'Beranda', target: { view: 'home' } },
        { label: route.label || 'Katalog' },
      ];
    case 'search':
      return [{ label: 'Pencarian' }];
    case 'mylist':
      return [{ label: 'Watchlist' }];
    case 'downloads':
      return [{ label: 'Download' }];
    case 'detail':
      return [
        { label: 'Beranda', target: { view: 'home' } },
        { label: route.title || 'Detail Konten' },
      ];
    case 'watch':
      return [
        { label: 'Beranda', target: { view: 'home' } },
        { label: route.title || 'Pemutar' },
      ];
    case 'settings':
      return [{ label: 'Pengaturan' }];
    case 'cast-receiver':
      return [{ label: 'Mode Layar Penerima' }];
  }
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

  const activeProviderName =
    providers.find((p) => p.id === activeProviderId)?.name || activeProviderId || 'Provider';

  const dockItems = useMemo<FloatingNavItem[]>(
    () => [
      { id: 'home', icon: <Home size={19} aria-hidden="true" />, label: 'Home' },
      { id: 'search', icon: <Search size={19} aria-hidden="true" />, label: 'Search' },
      { id: 'mylist', icon: <Bookmark size={19} aria-hidden="true" />, label: 'Watchlist' },
      {
        id: 'downloads',
        icon: <Download size={19} aria-hidden="true" />,
        label: 'Download',
        badgeCount: downloadCount,
      },
    ],
    [downloadCount]
  );

  const sidebarNavItems: Array<{
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
    route: AppRoute;
    active: boolean;
    count?: number;
  }> = [
    {
      id: 'home',
      label: 'Beranda',
      icon: Home,
      route: { view: 'home' },
      active: route.view === 'home',
    },
    {
      id: 'catalog',
      label: 'Katalog',
      icon: Compass,
      route: { view: 'catalog' },
      active: route.view === 'catalog',
    },
    {
      id: 'search',
      label: 'Pencarian',
      icon: Search,
      route: { view: 'search' },
      active: route.view === 'search',
    },
    {
      id: 'mylist',
      label: 'Watchlist',
      icon: Bookmark,
      route: { view: 'mylist' },
      active: route.view === 'mylist',
    },
    {
      id: 'downloads',
      label: 'Download',
      icon: Download,
      route: { view: 'downloads' },
      active: route.view === 'downloads',
      count: downloadCount > 0 ? downloadCount : undefined,
    },
    {
      id: 'settings',
      label: 'Pengaturan',
      icon: Settings,
      route: { view: 'settings' },
      active: route.view === 'settings',
    },
  ];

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
  const breadcrumbs = getBreadcrumbTrail(route);

  const renderProviderList = (compact: boolean) => (
    <>
      {/* Cast Receiver Shortcut */}
      <section className="space-y-1.5">
        <p className="px-2.5 text-[11px] font-medium text-[#6E7788]">Transmisi</p>
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false);
            onNavigate({ view: 'cast-receiver' });
          }}
          className={`w-full px-3 py-2.5 rounded-xl text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
            route.view === 'cast-receiver'
              ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/25'
              : 'text-[#A6AEBE] hover:bg-white/[0.04] hover:text-[#ECEFF4] border border-transparent'
          }`}
        >
          <Cast className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium truncate">Mode Layar Penerima</span>
            {!compact && (
              <span
                className={`block text-[11px] truncate ${
                  route.view === 'cast-receiver' ? 'text-[#CBE3FF]/75' : 'text-[#6E7788]'
                }`}
              >
                Terima transmisi di TV atau laptop ini
              </span>
            )}
          </span>
        </button>
      </section>

      {/* Recently Used Providers */}
      {providerHistory.length > 0 && (
        <section className="space-y-1.5 pt-3 border-t border-white/[0.07]">
          <div className="px-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[#6E7788] inline-flex items-center gap-1.5">
              <Clock className="w-3 h-3" aria-hidden="true" />
              <span className="tabular-nums">Terakhir Dipakai ({providerHistory.length})</span>
            </span>
            <button
              type="button"
              onClick={onClearProviderHistory}
              className="text-[11px] text-[#6E7788] hover:text-[#FFB4AB] transition-colors cursor-pointer"
            >
              Bersihkan
            </button>
          </div>

          <div className="space-y-0.5">
            {providerHistory.slice(0, compact ? 4 : 8).map((item) => {
              const isActive = item.id === activeProviderId;
              return (
                <div
                  key={item.id}
                  className={`flex items-center rounded-xl transition-colors ${
                    isActive
                      ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/25'
                      : 'hover:bg-white/[0.04] text-[#A6AEBE] hover:text-[#ECEFF4] border border-transparent'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleChooseProvider(item.id)}
                    className="flex-1 min-w-0 px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium truncate">{item.name}</p>
                      <p
                        className={`text-[11px] tabular-nums ${
                          isActive ? 'text-[#CBE3FF]/75' : 'text-[#6E7788]'
                        }`}
                      >
                        {formatRelativeUsed(item.lastUsedAt)}
                      </p>
                    </div>
                    {isActive && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                  </button>

                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => onRemoveProviderHistory(item.id)}
                      aria-label={`Hapus ${item.name} dari riwayat`}
                      className="p-2 mr-0.5 rounded-lg text-[#6E7788] hover:text-[#FFB4AB] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* All Active Providers */}
      {providers.length > 0 && (
        <section className="space-y-1.5 pt-3 border-t border-white/[0.07]">
          <p className="px-2.5 text-[11px] font-medium text-[#6E7788] tabular-nums">
            Provider Aktif ({providers.length})
          </p>
          <div className="space-y-0.5">
            {providers.map((provider) => {
              const isActive = provider.id === activeProviderId;
              return (
                <button
                  key={provider.id}
                  type="button"
                  onClick={() => handleChooseProvider(provider.id)}
                  className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/25'
                      : 'text-[#A6AEBE] hover:bg-white/[0.04] hover:text-[#ECEFF4] border border-transparent'
                  }`}
                >
                  <span className="text-[13px] font-medium truncate">{provider.name}</span>
                  {isActive && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </section>
      )}
    </>
  );

  return (
    <div className="min-h-screen flex bg-[#0B0D11] text-[#ECEFF4]">
      {/* Desktop Persistent Minimalist SaaS Sidebar (Material You Tonal Nav) */}
      <aside
        aria-label="Navigasi workspace"
        className="hidden lg:flex lg:flex-col lg:w-[248px] lg:shrink-0 sticky top-0 h-screen bg-[#0F1218] border-r border-white/[0.07]"
      >
        {/* Brand Zone — Single clean text element */}
        <div className="h-14 px-5 flex items-center border-b border-white/[0.07] shrink-0">
          <button
            type="button"
            onClick={() => onNavigate({ view: 'home' })}
            className="font-display text-base font-semibold tracking-tight text-[#ECEFF4] hover:text-[#A8C7FA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Simply
          </button>
        </div>

        {/* Scrollable Nav + Provider Switcher */}
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5 no-scrollbar">
          <nav aria-label="Menu utama" className="space-y-0.5">
            {sidebarNavItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.route)}
                  aria-current={item.active ? 'page' : undefined}
                  className={`w-full px-3 py-2.5 rounded-xl text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                    item.active
                      ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/25 font-medium'
                      : 'text-[#A6AEBE] hover:bg-white/[0.04] hover:text-[#ECEFF4] border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" aria-hidden={true} />
                    <span className="text-[13px] truncate whitespace-nowrap">{item.label}</span>
                  </span>
                  {item.count !== undefined && (
                    <span className="text-[11px] font-mono tabular-nums text-[#A8C7FA]">
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {renderProviderList(true)}
        </div>
      </aside>

      {/* Main Workspace Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Contextual Sticky Top Bar (Modern SaaS Header) */}
        <header className="sticky top-0 z-30 h-14 bg-[#0B0D11]/85 backdrop-blur-md border-b border-white/[0.07]">
          <div className="h-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
            {/* Left: Mobile Menu + Contextual Breadcrumb */}
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Menu dan riwayat provider"
                aria-expanded={drawerOpen}
                className="lg:hidden w-9 h-9 rounded-xl flex items-center justify-center text-[#A6AEBE] hover:text-[#ECEFF4] hover:bg-white/[0.06] transition-colors shrink-0 cursor-pointer"
              >
                <Menu className="w-5 h-5" aria-hidden="true" />
              </button>

              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
                <span className="lg:hidden font-display font-semibold text-[#ECEFF4] whitespace-nowrap shrink-0 mr-1">
                  Simply
                </span>
                <span className="lg:hidden text-[#2A303E]" aria-hidden="true">
                  /
                </span>
                {breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === breadcrumbs.length - 1;
                  return (
                    <React.Fragment key={`${crumb.label}-${idx}`}>
                      {idx > 0 && (
                        <ChevronRight
                          className="w-3.5 h-3.5 text-[#6E7788] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      {crumb.target && !isLast ? (
                        <button
                          type="button"
                          onClick={() => onNavigate(crumb.target!)}
                          className="text-[#A6AEBE] hover:text-[#ECEFF4] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {crumb.label}
                        </button>
                      ) : (
                        <span className="text-[#ECEFF4] font-medium truncate max-w-[180px] sm:max-w-[320px]">
                          {crumb.label}
                        </span>
                      )}
                    </React.Fragment>
                  );
                })}
              </nav>
            </div>

            {/* Right: Minimalist Utility Actions (Provider quick selector + Search/Settings) */}
            <div className="flex items-center gap-2 shrink-0">
              {providers.length > 0 && (
                <div className="hidden sm:flex items-center">
                  <label htmlFor="topbar-provider-select" className="sr-only">
                    Ganti provider aktif
                  </label>
                  <select
                    id="topbar-provider-select"
                    value={activeProviderId}
                    onChange={(e) => onSelectProvider(e.target.value)}
                    aria-label={`Provider aktif: ${activeProviderName}`}
                    className="h-9 bg-[#11141A] hover:bg-[#161A22] border border-white/[0.09] text-xs font-medium text-[#ECEFF4] rounded-xl px-3 pr-7 focus:outline-none focus:border-[#A8C7FA] transition-colors max-w-[170px] truncate cursor-pointer"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#11141A] text-[#ECEFF4]">
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {route.view !== 'search' && (
                <button
                  type="button"
                  onClick={() => onNavigate({ view: 'search' })}
                  aria-label="Cari film atau serial"
                  className="h-9 px-3 rounded-xl bg-[#11141A] hover:bg-[#161A22] border border-white/[0.09] text-xs font-medium text-[#A6AEBE] hover:text-[#ECEFF4] transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden md:inline">Cari</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  onNavigate(isSettingsActive ? { view: 'home' } : { view: 'settings' })
                }
                aria-label="Pengaturan"
                aria-pressed={isSettingsActive}
                className={`lg:hidden w-9 h-9 rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  isSettingsActive
                    ? 'bg-[#163052] text-[#CBE3FF] border border-[#A8C7FA]/25'
                    : 'text-[#A6AEBE] hover:text-[#ECEFF4] hover:bg-white/[0.06]'
                }`}
              >
                <Settings className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>

        {/* Main Viewport Content */}
        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-28 lg:pb-12">
          {children}
        </main>
      </div>

      {/* Mobile Slide-Over Drawer — Provider Usage History & Switcher */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Riwayat provider"
        >
          <button
            type="button"
            aria-label="Tutup panel riwayat provider"
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-black/65 backdrop-blur-xs cursor-pointer"
          />

          <aside className="relative z-10 w-[86vw] max-w-[320px] h-full bg-[#0F1218] border-r border-white/[0.09] rounded-r-2xl mui-elevation-3 flex flex-col overflow-hidden">
            <div className="h-14 px-4 flex items-center justify-between border-b border-white/[0.07]">
              <h2 className="font-display text-sm font-semibold text-[#ECEFF4]">
                Workspace & Provider
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Tutup"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-[#A6AEBE] hover:text-[#ECEFF4] hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
              {renderProviderList(false)}
            </div>
          </aside>
        </div>
      )}

      {/* Mobile Floating Navigation Dock (Hidden on Desktop where Sidebar is persistent) */}
      <FloatingNav
        items={dockItems}
        activeId={activeDockId}
        onSelect={(id) => {
          const target = DOCK_ROUTES[id];
          if (target) onNavigate(target);
        }}
      />

      {/* Material You Minimalist Snackbar Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 lg:bottom-6 right-4 sm:right-6 z-50 max-w-sm bg-[#161A22] text-[#ECEFF4] border border-white/[0.12] text-sm font-medium px-4 py-3 rounded-xl mui-elevation-3 flex items-center gap-3"
        >
          <span className="flex-1">{toastMessage}</span>
          <button
            type="button"
            onClick={onDismissToast}
            aria-label="Tutup notifikasi"
            className="text-[#A6AEBE] hover:text-[#ECEFF4] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
