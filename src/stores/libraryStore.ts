import { useCallback, useEffect, useState } from 'react';
import type {
  ContinueWatchingItem,
  DownloadItem,
  PlayerPreferences,
  ProviderHistoryItem,
  WatchlistItem,
} from '../types/valora';

const WATCHLIST_KEY = 'valora_watchlist_v1';
const CONTINUE_KEY = 'valora_continue_watching_v1';
const PREFS_KEY = 'valora_player_prefs_v1';
const PROVIDER_KEY = 'valora_active_provider_v1';
const PROVIDER_HISTORY_KEY = 'simply_provider_history_v1';
const DOWNLOADS_KEY = 'simply_downloads_v1';
const RECENT_SEARCHES_KEY = 'simply_recent_searches_v1';
const MAX_RECENT_SEARCHES = 5;

const DEFAULT_PREFS: PlayerPreferences = {
  autoplay: false,
  defaultMuted: false,
  preferredSubtitleLang: 'id',
  dohProvider: 'off',
  customDohUrl: '',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function makeStableContentId(provider: string, link: string): string {
  return `${provider}::${link}`;
}

export function useValoraLibrary() {
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>(() =>
    readStorage<WatchlistItem[]>(WATCHLIST_KEY, [])
  );
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingItem[]>(() =>
    readStorage<ContinueWatchingItem[]>(CONTINUE_KEY, [])
  );
  const [preferences, setPreferences] = useState<PlayerPreferences>(() => ({
    ...DEFAULT_PREFS,
    ...readStorage<Partial<PlayerPreferences>>(PREFS_KEY, {}),
  }));
  const [savedProviderId, setSavedProviderId] = useState<string>(() =>
    readStorage<string>(PROVIDER_KEY, 'valorafilm')
  );
  const [providerHistory, setProviderHistory] = useState<ProviderHistoryItem[]>(() =>
    readStorage<ProviderHistoryItem[]>(PROVIDER_HISTORY_KEY, [])
  );
  const [downloads, setDownloads] = useState<DownloadItem[]>(() =>
    readStorage<DownloadItem[]>(DOWNLOADS_KEY, [])
  );
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    const stored = readStorage<unknown>(RECENT_SEARCHES_KEY, []);
    if (!Array.isArray(stored)) return [];
    return stored
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim())
      .slice(0, MAX_RECENT_SEARCHES);
  });

  useEffect(() => {
    writeStorage(WATCHLIST_KEY, watchlist);
  }, [watchlist]);

  useEffect(() => {
    writeStorage(CONTINUE_KEY, continueWatching);
  }, [continueWatching]);

  useEffect(() => {
    writeStorage(PREFS_KEY, preferences);
  }, [preferences]);

  useEffect(() => {
    writeStorage(PROVIDER_KEY, savedProviderId);
  }, [savedProviderId]);

  useEffect(() => {
    writeStorage(PROVIDER_HISTORY_KEY, providerHistory);
  }, [providerHistory]);

  useEffect(() => {
    writeStorage(DOWNLOADS_KEY, downloads);
  }, [downloads]);

  useEffect(() => {
    writeStorage(RECENT_SEARCHES_KEY, recentSearches);
  }, [recentSearches]);

  const isInWatchlist = useCallback(
    (provider: string, link: string) => {
      const id = makeStableContentId(provider, link);
      return watchlist.some((item) => item.id === id);
    },
    [watchlist]
  );

  const toggleWatchlist = useCallback(
    (item: Omit<WatchlistItem, 'id' | 'addedAt'>): boolean => {
      const id = makeStableContentId(item.provider, item.link);
      let added = false;
      setWatchlist((prev) => {
        const exists = prev.some((entry) => entry.id === id);
        if (exists) {
          added = false;
          return prev.filter((entry) => entry.id !== id);
        }
        added = true;
        return [{ ...item, id, addedAt: Date.now() }, ...prev].slice(0, 120);
      });
      return added;
    },
    []
  );

  const removeFromWatchlist = useCallback((id: string) => {
    setWatchlist((prev) => prev.filter((entry) => entry.id !== id));
  }, []);

  const clearWatchlist = useCallback(() => {
    setWatchlist([]);
  }, []);

  const savePlaybackProgress = useCallback(
    (entry: Omit<ContinueWatchingItem, 'id' | 'updatedAt'>) => {
      const id = makeStableContentId(entry.provider, entry.contentLink);
      setContinueWatching((prev) => {
        const filtered = prev.filter((item) => item.id !== id);
        return [{ ...entry, id, updatedAt: Date.now() }, ...filtered].slice(0, 40);
      });
    },
    []
  );

  const removeContinueWatching = useCallback((id: string) => {
    setContinueWatching((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearContinueWatching = useCallback(() => {
    setContinueWatching([]);
  }, []);

  const recordProviderUsage = useCallback((id: string, name: string) => {
    if (!id) return;
    setProviderHistory((prev) => {
      const filtered = prev.filter((item) => item.id !== id);
      return [{ id, name: name || id, lastUsedAt: Date.now() }, ...filtered].slice(0, 30);
    });
  }, []);

  const removeProviderHistory = useCallback((id: string) => {
    setProviderHistory((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearProviderHistory = useCallback(() => {
    setProviderHistory([]);
  }, []);

  const addDownload = useCallback(
    (entry: Omit<DownloadItem, 'id' | 'savedAt'>) => {
      const id = `${entry.provider}::${entry.playLink}::${entry.server}::${entry.quality || ''}`;
      setDownloads((prev) => {
        const filtered = prev.filter((item) => item.id !== id);
        return [{ ...entry, id, savedAt: Date.now() }, ...filtered].slice(0, 80);
      });
    },
    []
  );

  const removeDownload = useCallback((id: string) => {
    setDownloads((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearDownloads = useCallback(() => {
    setDownloads([]);
  }, []);

  const recordRecentSearch = useCallback((rawQuery: string) => {
    const cleaned = rawQuery.trim();
    if (!cleaned) return;
    const normalized = cleaned.toLowerCase();
    setRecentSearches((prev) => {
      const deduped = prev.filter((item) => item.toLowerCase() !== normalized);
      return [cleaned, ...deduped].slice(0, MAX_RECENT_SEARCHES);
    });
  }, []);

  const removeRecentSearch = useCallback((rawQuery: string) => {
    const normalized = rawQuery.trim().toLowerCase();
    setRecentSearches((prev) =>
      prev.filter((item) => item.toLowerCase() !== normalized)
    );
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
  }, []);

  const updatePreferences = useCallback((patch: Partial<PlayerPreferences>) => {
    setPreferences((prev) => ({ ...prev, ...patch }));
  }, []);

  return {
    watchlist,
    continueWatching,
    preferences,
    savedProviderId,
    setSavedProviderId,
    providerHistory,
    recordProviderUsage,
    removeProviderHistory,
    clearProviderHistory,
    downloads,
    addDownload,
    removeDownload,
    clearDownloads,
    recentSearches,
    recordRecentSearch,
    removeRecentSearch,
    clearRecentSearches,
    isInWatchlist,
    toggleWatchlist,
    removeFromWatchlist,
    clearWatchlist,
    savePlaybackProgress,
    removeContinueWatching,
    clearContinueWatching,
    updatePreferences,
  };
}
