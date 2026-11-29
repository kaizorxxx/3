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

export type ModerationStatus =
  | 'pending_review'
  | 'approved'
  | 'restricted'
  | 'blocked'
  | 'needs_recheck';

export type ContentFlag =
  | 'sexual_content'
  | 'explicit_nudity'
  | 'adult_content'
  | 'strong_language'
  | 'violence'
  | 'graphic_violence'
  | 'substance_use'
  | 'unknown_content';

export interface AdminModerationRecord {
  content_id: string;
  provider_id: string;
  canonical_link: string;
  content_type: string;
  title: string;
  original_title: string;
  synopsis: string;
  genres_json: string;
  tags_json: string;
  artwork_urls_json: string;
  moderation_status: ModerationStatus;
  age_rating: string;
  content_flags: string;
  moderation_score: number;
  confidence: number;
  moderation_reason: string | null;
  reviewed_at: number | null;
  reviewed_by: string | null;
  policy_version: string;
  created_at: number;
  updated_at: number;
}

export interface AdminAuditEntry {
  id: number;
  content_id: string;
  provider_id: string;
  previous_status: string | null;
  new_status: string;
  action: string;
  actor: string;
  reason: string | null;
  flags_json: string;
  score: number | null;
  policy_version: string;
  created_at: number;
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
  | { view: 'detail'; provider: string; link: string; title?: string; image?: string }
  | {
      view: 'watch';
      provider: string;
      contentLink: string;
      playLink: string;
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
  | { view: 'cast-receiver'; code?: string }
  | { view: 'admin-moderation' };
