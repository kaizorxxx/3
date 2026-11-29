import type { AxiosStatic } from 'axios';
import type * as CheerioType from 'cheerio';

export interface ManifestEntry {
  display_name?: string;
  name?: string;
  value: string;
  version?: string;
  icon?: string;
  disabled?: boolean;
  type?: string;
  [key: string]: unknown;
}

export interface ProviderSummary {
  id: string;
  name: string;
  version?: string;
  icon?: string;
  type?: string;
  disabled: boolean;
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

export interface StreamSubtitle {
  title?: string;
  language?: string;
  uri?: string;
  url?: string;
  type?: string;
}

export interface Stream {
  server: string;
  link: string;
  type: string;
  quality?: '360' | '480' | '720' | '1080' | '2160' | '360p' | '480p' | '720p' | '1080p' | '2160p' | string;
  subtitles?: StreamSubtitle[];
  headers?: Record<string, string>;
}

export interface SafeStream {
  server: string;
  link: string;
  directLink?: string;
  type: string;
  quality?: string;
  subtitles?: Array<{
    title: string;
    language?: string;
    uri: string;
    type?: string;
  }>;
  requiresCustomHeaders: boolean;
}

export interface ProviderContext {
  axios: AxiosStatic;
  cheerio: typeof CheerioType;
  commonHeaders: Record<string, string>;
  Aes?: unknown;
  getBaseUrl?: (providerValue: string) => Promise<string>;
  openWebView?: (url: string) => Promise<string>;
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
