export interface ProviderSummary {
  id: string;
  name: string;
  version?: string;
  icon?: string;
  type?: string;
  disabled: boolean;
}

export interface RuntimeStatus {
  providersReady: boolean;
  manifestFound: boolean;
  enabledCount: number;
  disabledCount: number;
  totalCount: number;
  manifestVersion?: string;
  providerContextNotes: string[];
  reasonCode?: 'PROVIDERS_NOT_FOUND' | 'MANIFEST_INVALID' | 'READY';
  message: string;
}

export interface CatalogItem {
  title: string;
  filter: string;
}

export interface Post {
  title: string;
  link: string;
  image: string;
  provider?: string;
}

export interface DirectLink {
  title: string;
  link: string;
  type?: string;
  description?: string;
  image?: string;
}

export interface ContentLink {
  title: string;
  quality?: string;
  episodesLink?: string;
  directLinks?: DirectLink[];
}

export interface Info {
  title: string;
  image?: string;
  poster?: string;
  logo?: string;
  synopsis?: string;
  imdbId?: string;
  tmdbId?: string;
  type?: string;
  tags?: string[];
  cast?: string[];
  rating?: string;
  linkList?: ContentLink[];
  webUrl?: string;
}

export interface EpisodeLink {
  title: string;
  link: string;
  description?: string;
  image?: string;
}

export interface SafeStreamSubtitle {
  title: string;
  language?: string;
  uri: string;
  type?: string;
}

export interface SafeStream {
  server: string;
  link: string;
  directLink?: string;
  type: string;
  quality?: string;
  subtitles?: SafeStreamSubtitle[];
  requiresCustomHeaders: boolean;
}

export interface WatchlistItem {
  id: string;
  provider: string;
  link: string;
  title: string;
  image: string;
  type?: string;
  addedAt: number;
}

export interface ContinueWatchingItem {
  id: string;
  provider: string;
  contentLink: string;
  playLink: string;
  title: string;
  episodeTitle?: string;
  image: string;
  type: 'movie' | 'series';
  positionSeconds: number;
  durationSeconds: number;
  updatedAt: number;
}

export interface ProviderHistoryItem {
  id: string;
  name: string;
  lastUsedAt: number;
}

export interface DownloadItem {
  id: string;
  provider: string;
  contentLink: string;
  playLink: string;
  title: string;
  episodeTitle?: string;
  image: string;
  type: 'movie' | 'series';
  server: string;
  quality?: string;
  format: string;
  downloadUrl: string;
  savedAt: number;
}

export type DohProvider = 'off' | 'cloudflare' | 'google' | 'adguard' | 'custom';

export interface DohTestResult {
  ok: boolean;
  provider: DohProvider;
  endpoint: string | null;
  domain: string;
  addresses: string[];
  latencyMs: number;
  fallbackUsed: boolean;
  message: string;
}

export interface PlayerPreferences {
  autoplay: boolean;
  defaultMuted: boolean;
  preferredSubtitleLang: string;
  dohProvider: DohProvider;
  customDohUrl: string;
}

export interface WatchQueueItem {
  playLink: string;
  title: string;
  episodeTitle?: string;
  type: 'movie' | 'series';
}

export type AppRoute =
  | { view: 'home' }
  | { view: 'catalog'; filter?: string; label?: string }
  | { view: 'search'; initialQuery?: string }
  | {
      view: 'detail';
      provider: string;
      link: string;
      imdbId?: string;
      title?: string;
      image?: string;
    }
  | {
      view: 'watch';
      provider: string;
      contentLink: string;
      playLink: string;
      imdbId?: string;
      type: 'movie' | 'series';
      title: string;
      episodeTitle?: string;
      image?: string;
      resumeAt?: number;
      episodeQueue?: WatchQueueItem[];
      currentEpisodeIndex?: number;
    }
  | { view: 'mylist' }
  | { view: 'downloads' }
  | { view: 'settings' }
  | { view: 'cast-receiver'; code?: string };
