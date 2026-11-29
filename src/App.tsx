import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { CastReceiverPage } from './pages/CastReceiverPage';
import { CatalogPage } from './pages/CatalogPage';
import { DetailPage } from './pages/DetailPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { HomePage } from './pages/HomePage';
import { MyListPage } from './pages/MyListPage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { WatchPage } from './pages/WatchPage';
import { providerAdapter } from './services/providerAdapter';
import {
  buildUrlForRoute,
  getContentMappingByImdb,
  getImdbByContentLink,
  normalizeImdbId,
  parseLocationToRoute,
  readStoredProviderId,
} from './services/titleRouting';
import { useValoraLibrary } from './stores/libraryStore';
import type {
  AppRoute,
  ProviderSummary,
  RuntimeStatus,
} from './types/valora';

function resolveInitialRoute(): AppRoute {
  if (typeof window === 'undefined') return { view: 'home' };
  return parseLocationToRoute(
    window.location,
    readStoredProviderId(),
    window.history.state
  );
}

function enrichRouteWithCachedImdb(route: AppRoute): AppRoute {
  if (route.view === 'detail') {
    const imdbId =
      normalizeImdbId(route.imdbId) || getImdbByContentLink(route.provider, route.link);
    return imdbId ? { ...route, imdbId } : route;
  }
  if (route.view === 'watch') {
    const imdbId =
      normalizeImdbId(route.imdbId) ||
      getImdbByContentLink(route.provider, route.contentLink);
    return imdbId ? { ...route, imdbId } : route;
  }
  return route;
}

function syncBrowserUrl(route: AppRoute, mode: 'push' | 'replace'): void {
  if (typeof window === 'undefined') return;
  try {
    const nextUrl = buildUrlForRoute(route);
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    const state = { valoraRoute: route };
    if (mode === 'push' && nextUrl !== currentUrl) {
      window.history.pushState(state, '', nextUrl);
    } else {
      window.history.replaceState(state, '', nextUrl);
    }
  } catch {
    // Ignore history API errors inside restricted sandbox environments
  }
}

export default function App() {
  const [routeStack, setRouteStack] = useState<AppRoute[]>(() => [resolveInitialRoute()]);
  const currentRoute = routeStack[routeStack.length - 1];

  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatus | null>(null);
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [refreshingRuntime, setRefreshingRuntime] = useState(true);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const library = useValoraLibrary();

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  }, []);

  const loadProviders = useCallback(
    async (refresh = false) => {
      setRefreshingRuntime(true);
      try {
        const res = await providerAdapter.getProviders({ refresh });
        setRuntimeStatus(res.runtime);
        setProviders(res.providers);

        if (res.providers.length > 0) {
          const matched = res.providers.find((p) => p.id === library.savedProviderId);
          const resolved =
            matched ||
            res.providers.find((p) => p.id === 'valorafilm') ||
            res.providers[0];
          if (!matched) {
            library.setSavedProviderId(resolved.id);
          }
          library.recordProviderUsage(resolved.id, resolved.name);
        }
        if (refresh) {
          showToast(
            res.runtime.providersReady
              ? `${res.providers.length} provider aktif berhasil dimuat.`
              : 'Repository valorafilm-providers belum ditemukan pada server.'
          );
        }
      } catch {
        setRuntimeStatus({
          providersReady: false,
          manifestFound: false,
          enabledCount: 0,
          disabledCount: 0,
          totalCount: 0,
          providerContextNotes: [],
          reasonCode: 'PROVIDERS_NOT_FOUND',
          message: 'Gagal memeriksa status runtime provider dari server.',
        });
        setProviders([]);
      } finally {
        setRefreshingRuntime(false);
      }
    },
    [
      library.savedProviderId,
      library.setSavedProviderId,
      library.recordProviderUsage,
      showToast,
    ]
  );

  useEffect(() => {
    loadProviders(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stamp initial history state and keep SPA synced with browser Back/Forward
  useEffect(() => {
    syncBrowserUrl(currentRoute, 'replace');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const parsed = parseLocationToRoute(
        window.location,
        library.savedProviderId,
        event.state
      );
      setRouteStack([parsed]);
      window.scrollTo({ top: 0, behavior: 'auto' });
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [library.savedProviderId]);

  // Keep browser tab title aligned with current film/page
  useEffect(() => {
    if (currentRoute.view === 'detail' || currentRoute.view === 'watch') {
      const label = currentRoute.title || currentRoute.imdbId;
      document.title = label ? `${label} · Simply` : 'Simply';
    } else {
      document.title = 'Simply';
    }
  }, [currentRoute]);

  const navigate = useCallback((rawNext: AppRoute) => {
    const next = enrichRouteWithCachedImdb(rawNext);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    syncBrowserUrl(next, 'push');
    setRouteStack((prev) => {
      // Top-level tabs reset navigation stack cleanly
      if (
        next.view === 'home' ||
        next.view === 'catalog' ||
        next.view === 'search' ||
        next.view === 'mylist' ||
        next.view === 'downloads' ||
        next.view === 'settings' ||
        next.view === 'cast-receiver'
      ) {
        return [next];
      }
      return [...prev, next];
    });
  }, []);

  const goBack = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setRouteStack((prev) => {
      const nextStack = prev.length > 1 ? prev.slice(0, -1) : [{ view: 'home' as const }];
      const target = nextStack[nextStack.length - 1];
      syncBrowserUrl(target, 'replace');
      return nextStack;
    });
  }, []);

  const handleResolvedTitle = useCallback(
    (payload: {
      provider: string;
      link: string;
      imdbId?: string;
      title?: string;
      image?: string;
    }) => {
      setRouteStack((prev) => {
        if (prev.length === 0) return prev;
        const top = prev[prev.length - 1];
        if (top.view !== 'detail') return prev;

        const nextImdb = normalizeImdbId(payload.imdbId) || top.imdbId;
        const nextLink = payload.link || top.link;
        const nextTitle = payload.title || top.title;
        const nextImage = payload.image || top.image;

        const changed =
          top.imdbId !== nextImdb ||
          top.link !== nextLink ||
          top.title !== nextTitle ||
          top.image !== nextImage ||
          top.provider !== payload.provider;

        const updated: AppRoute = {
          ...top,
          provider: payload.provider,
          link: nextLink,
          imdbId: nextImdb,
          title: nextTitle,
          image: nextImage,
        };

        syncBrowserUrl(updated, 'replace');
        if (!changed) return prev;
        return [...prev.slice(0, -1), updated];
      });
    },
    []
  );

  const activeProviderId =
    providers.find((p) => p.id === library.savedProviderId)?.id ||
    providers[0]?.id ||
    'valorafilm';

  const handleSelectProvider = useCallback(
    (providerId: string) => {
      library.setSavedProviderId(providerId);
      const found = providers.find((p) => p.id === providerId);
      library.recordProviderUsage(providerId, found?.name || providerId);
      if (found) {
        showToast(`Provider aktif diubah ke ${found.name}`);
      }

      // If currently viewing an IMDb-identified detail page, seamlessly resolve it on the new provider
      setRouteStack((prev) => {
        const top = prev[prev.length - 1];
        if (top?.view === 'detail' && top.imdbId && top.provider !== providerId) {
          const cached = getContentMappingByImdb(top.imdbId, providerId);
          const updated: AppRoute = {
            ...top,
            provider: providerId,
            link: cached && cached.provider === providerId ? cached.link : '',
          };
          syncBrowserUrl(updated, 'replace');
          return [...prev.slice(0, -1), updated];
        }
        return prev;
      });
    },
    [library, providers, showToast]
  );

  return (
    <AppShell
      route={currentRoute}
      onNavigate={navigate}
      providers={providers}
      activeProviderId={activeProviderId}
      providerHistory={library.providerHistory}
      onSelectProvider={handleSelectProvider}
      onRemoveProviderHistory={(id) => {
        library.removeProviderHistory(id);
        showToast('Provider dihapus dari riwayat.');
      }}
      onClearProviderHistory={() => {
        library.clearProviderHistory();
        showToast('Riwayat provider dibersihkan.');
      }}
      downloadCount={library.downloads.length}
      toastMessage={toastMessage}
      onDismissToast={() => setToastMessage(null)}
    >
      {currentRoute.view === 'home' && (
        <HomePage
          runtimeStatus={runtimeStatus}
          providers={providers}
          activeProviderId={activeProviderId}
          onSelectProvider={handleSelectProvider}
          onRefreshRuntime={() => loadProviders(true)}
          refreshingRuntime={refreshingRuntime}
          continueWatching={library.continueWatching}
          onRemoveContinue={(id) => {
            library.removeContinueWatching(id);
            showToast('Item dihapus dari riwayat tontonan.');
          }}
          onNavigate={navigate}
        />
      )}

      {currentRoute.view === 'catalog' && (
        <CatalogPage
          runtimeStatus={runtimeStatus}
          providers={providers}
          activeProviderId={activeProviderId}
          onSelectProvider={handleSelectProvider}
          onRefreshRuntime={() => loadProviders(true)}
          refreshingRuntime={refreshingRuntime}
          initialFilter={currentRoute.filter}
          initialLabel={currentRoute.label}
          onNavigate={navigate}
        />
      )}

      {currentRoute.view === 'search' && (
        <SearchPage
          runtimeStatus={runtimeStatus}
          providers={providers}
          activeProviderId={activeProviderId}
          onSelectProvider={handleSelectProvider}
          onRefreshRuntime={() => loadProviders(true)}
          refreshingRuntime={refreshingRuntime}
          initialQuery={currentRoute.initialQuery}
          recentSearches={library.recentSearches}
          onRecordRecentSearch={library.recordRecentSearch}
          onRemoveRecentSearch={library.removeRecentSearch}
          onClearRecentSearches={() => {
            library.clearRecentSearches();
            showToast('Riwayat pencarian dibersihkan.');
          }}
          onNavigate={navigate}
        />
      )}

      {currentRoute.view === 'detail' && (
        <DetailPage
          provider={currentRoute.provider}
          link={currentRoute.link}
          imdbId={currentRoute.imdbId}
          fallbackTitle={currentRoute.title}
          fallbackImage={currentRoute.image}
          inWatchlist={
            currentRoute.link
              ? library.isInWatchlist(currentRoute.provider, currentRoute.link)
              : false
          }
          onToggleWatchlist={(payload) => {
            const added = library.toggleWatchlist(payload);
            showToast(
              added ? 'Ditambahkan ke Watchlist.' : 'Dihapus dari Watchlist.'
            );
          }}
          onResolvedTitle={handleResolvedTitle}
          onCopyShareLink={(path) => {
            showToast(`Link ${path} berhasil disalin.`);
          }}
          onNavigate={navigate}
          onBack={goBack}
        />
      )}

      {currentRoute.view === 'watch' && (
        <WatchPage
          provider={currentRoute.provider}
          contentLink={currentRoute.contentLink}
          playLink={currentRoute.playLink}
          type={currentRoute.type}
          title={currentRoute.title}
          episodeTitle={currentRoute.episodeTitle}
          image={currentRoute.image}
          resumeAt={currentRoute.resumeAt}
          episodeQueue={currentRoute.episodeQueue}
          currentEpisodeIndex={currentRoute.currentEpisodeIndex}
          preferences={library.preferences}
          onPlayNextEpisode={(nextItem, nextIndex, queue) => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            setRouteStack((prev) => {
              const nextRoute: AppRoute = {
                view: 'watch',
                provider: currentRoute.provider,
                contentLink: currentRoute.contentLink,
                playLink: nextItem.playLink,
                imdbId: currentRoute.imdbId,
                type: nextItem.type,
                title: nextItem.title || currentRoute.title,
                episodeTitle: nextItem.episodeTitle,
                image: currentRoute.image,
                resumeAt: 0,
                episodeQueue: queue,
                currentEpisodeIndex: nextIndex,
              };
              syncBrowserUrl(nextRoute, 'replace');
              if (prev.length > 0 && prev[prev.length - 1].view === 'watch') {
                return [...prev.slice(0, -1), nextRoute];
              }
              return [...prev, nextRoute];
            });
          }}
          onSaveProgress={library.savePlaybackProgress}
          onSaveDownload={(entry) => {
            library.addDownload(entry);
            showToast(`Mengunduh ${entry.title} dan disimpan ke Download.`);
          }}
          onBackToDetail={() => {
            if (routeStack.length > 1) {
              goBack();
            } else {
              navigate({
                view: 'detail',
                provider: currentRoute.provider,
                link: currentRoute.contentLink,
                imdbId: currentRoute.imdbId,
                title: currentRoute.title,
                image: currentRoute.image,
              });
            }
          }}
        />
      )}

      {currentRoute.view === 'mylist' && (
        <MyListPage
          watchlist={library.watchlist}
          continueWatching={library.continueWatching}
          onRemoveWatchlist={(id) => {
            library.removeFromWatchlist(id);
            showToast('Item dihapus dari Watchlist.');
          }}
          onRemoveContinue={(id) => {
            library.removeContinueWatching(id);
            showToast('Item dihapus dari riwayat tontonan.');
          }}
          onNavigate={navigate}
        />
      )}

      {currentRoute.view === 'downloads' && (
        <DownloadsPage
          downloads={library.downloads}
          providers={providers}
          activeProviderId={activeProviderId}
          onSelectProvider={handleSelectProvider}
          onRemoveDownload={(id) => {
            library.removeDownload(id);
            showToast('Item dihapus dari daftar Download.');
          }}
          onClearDownloads={() => {
            library.clearDownloads();
            showToast('Daftar Download dibersihkan.');
          }}
          onNotify={showToast}
          onNavigate={navigate}
        />
      )}

      {currentRoute.view === 'settings' && (
        <SettingsPage
          runtimeStatus={runtimeStatus}
          providers={providers}
          activeProviderId={activeProviderId}
          onSelectProvider={handleSelectProvider}
          onRefreshRuntime={() => loadProviders(true)}
          refreshingRuntime={refreshingRuntime}
          preferences={library.preferences}
          onUpdatePreferences={library.updatePreferences}
          watchlistCount={library.watchlist.length}
          continueCount={library.continueWatching.length}
          onClearWatchlist={() => {
            library.clearWatchlist();
            showToast('Watchlist dikosongkan.');
          }}
          onClearContinue={() => {
            library.clearContinueWatching();
            showToast('Riwayat tontonan dikosongkan.');
          }}
        />
      )}

      {currentRoute.view === 'cast-receiver' && (
        <CastReceiverPage
          initialCode={currentRoute.code}
          onExit={() => {
            try {
              const url = new URL(window.location.href);
              if (url.searchParams.has('cast')) {
                url.searchParams.delete('cast');
                window.history.replaceState({}, '', url.toString());
              }
            } catch {
              // Ignore history errors
            }
            navigate({ view: 'home' });
          }}
        />
      )}
    </AppShell>
  );
}
