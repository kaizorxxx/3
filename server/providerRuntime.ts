import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import * as cheerio from 'cheerio';
import { getDohAwareAxios } from './dnsResolver.ts';
import { resolveConfinedPath } from './security.ts';
import type {
  CatalogItem,
  EpisodeLink,
  Info,
  ManifestEntry,
  Post,
  ProviderContext,
  ProviderSummary,
  RuntimeStatus,
  Stream,
} from './types.ts';

const requireFromHere = createRequire(import.meta.url);

export class ProviderRuntimeError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 500) {
    super(message);
    this.name = 'ProviderRuntimeError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

interface LoadedManifest {
  baseDir: string;
  entries: ProviderSummary[];
  enabledMap: Map<string, ProviderSummary>;
  disabledIds: Set<string>;
  manifestVersion?: string;
}

const DEFAULT_CANDIDATE_DIRS = [
  'valorafilm-providers',
  'valorafilm-providers-main',
  'providers-repo',
];

function resolveProvidersBaseDir(): string | null {
  const cwd = process.cwd();
  const envDir = process.env.PROVIDERS_DIR?.trim();

  if (envDir) {
    const resolvedEnv = path.resolve(cwd, envDir);
    if (fs.existsSync(path.join(resolvedEnv, 'manifest.json'))) {
      return resolvedEnv;
    }
  }

  for (const candidate of DEFAULT_CANDIDATE_DIRS) {
    const resolved = path.resolve(cwd, candidate);
    if (fs.existsSync(path.join(resolved, 'manifest.json'))) {
      return resolved;
    }
  }

  return null;
}

function normalizeManifestEntry(raw: ManifestEntry): ProviderSummary | null {
  const id = typeof raw.value === 'string' ? raw.value.trim() : '';
  if (!id) return null;
  const name =
    (typeof raw.display_name === 'string' && raw.display_name.trim()) ||
    (typeof raw.name === 'string' && raw.name.trim()) ||
    id;
  return {
    id,
    name,
    version: typeof raw.version === 'string' ? raw.version : undefined,
    icon: typeof raw.icon === 'string' ? raw.icon : undefined,
    type: typeof raw.type === 'string' ? raw.type : undefined,
    disabled: Boolean(raw.disabled),
  };
}

/**
 * Runtime loader for the original `valorafilm-providers` repository.
 * Reads `manifest.json` verbatim, never modifies provider source files,
 * never activates disabled providers, and dynamically invokes original provider modules.
 */
export class ProviderRuntime {
  private cachedManifest: LoadedManifest | null = null;
  private cachedContext: ProviderContext | null = null;
  private contextNotes: string[] = [];

  public getTimeoutMs(): number {
    const raw = Number(process.env.PROVIDER_TIMEOUT_MS);
    if (Number.isFinite(raw) && raw >= 2000 && raw <= 60000) {
      return raw;
    }
    return 15_000;
  }

  public refresh(): void {
    this.cachedManifest = null;
    this.cachedContext = null;
    this.contextNotes = [];
  }

  private loadManifest(): LoadedManifest | null {
    if (this.cachedManifest) {
      return this.cachedManifest;
    }

    const baseDir = resolveProvidersBaseDir();
    if (!baseDir) {
      return null;
    }

    const manifestPath = resolveConfinedPath(baseDir, 'manifest.json');
    if (!manifestPath || !fs.existsSync(manifestPath)) {
      return null;
    }

    let parsed: unknown;
    try {
      const content = fs.readFileSync(manifestPath, 'utf-8');
      parsed = JSON.parse(content);
    } catch {
      throw new ProviderRuntimeError(
        'MANIFEST_INVALID',
        'File manifest.json pada repository provider tidak dapat dibaca atau bukan JSON yang valid.',
        500
      );
    }

    const rawList: ManifestEntry[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { providers?: unknown }).providers)
        ? ((parsed as { providers: ManifestEntry[] }).providers)
        : [];

    const entries: ProviderSummary[] = [];
    const enabledMap = new Map<string, ProviderSummary>();
    const disabledIds = new Set<string>();

    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const normalized = normalizeManifestEntry(item as ManifestEntry);
      if (!normalized) continue;
      entries.push(normalized);
      if (normalized.disabled) {
        disabledIds.add(normalized.id);
      } else {
        enabledMap.set(normalized.id, normalized);
      }
    }

    let manifestVersion: string | undefined;
    const pkgPath = resolveConfinedPath(baseDir, 'package.json');
    if (pkgPath && fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as { version?: string };
        manifestVersion = pkg.version;
      } catch {
        // Optional metadata only
      }
    }

    this.cachedManifest = {
      baseDir,
      entries,
      enabledMap,
      disabledIds,
      manifestVersion,
    };

    return this.cachedManifest;
  }

  public getStatus(): RuntimeStatus {
    try {
      const manifest = this.loadManifest();
      if (!manifest) {
        return {
          providersReady: false,
          manifestFound: false,
          enabledCount: 0,
          disabledCount: 0,
          totalCount: 0,
          providerContextNotes: [
            'Direktori valorafilm-providers belum ditemukan pada server.',
          ],
          reasonCode: 'PROVIDERS_NOT_FOUND',
          message:
            'Repository valorafilm-providers belum terpasang di server. Letakkan folder valorafilm-providers (berisi manifest.json dan dist/ atau providers/) sesuai variabel PROVIDERS_DIR.',
        };
      }

      return {
        providersReady: manifest.enabledMap.size > 0,
        manifestFound: true,
        enabledCount: manifest.enabledMap.size,
        disabledCount: manifest.disabledIds.size,
        totalCount: manifest.entries.length,
        manifestVersion: manifest.manifestVersion,
        providerContextNotes:
          this.contextNotes.length > 0
            ? this.contextNotes
            : ['Manifest provider asli berhasil dibaca tanpa modifikasi.'],
        reasonCode: 'READY',
        message: `${manifest.enabledMap.size} provider aktif siap digunakan (${manifest.disabledIds.size} nonaktif sesuai manifest).`,
      };
    } catch (error) {
      const msg =
        error instanceof ProviderRuntimeError
          ? error.message
          : 'Gagal membaca manifest provider.';
      return {
        providersReady: false,
        manifestFound: false,
        enabledCount: 0,
        disabledCount: 0,
        totalCount: 0,
        providerContextNotes: [],
        reasonCode: 'MANIFEST_INVALID',
        message: msg,
      };
    }
  }

  /**
   * Returns strictly enabled providers from manifest.json.
   * Disabled providers are never returned as selectable or callable.
   */
  public getEnabledProviders(): {
    status: RuntimeStatus;
    providers: ProviderSummary[];
  } {
    const status = this.getStatus();
    if (!status.providersReady) {
      return { status, providers: [] };
    }
    const manifest = this.loadManifest();
    const providers = manifest ? Array.from(manifest.enabledMap.values()) : [];
    return { status, providers };
  }

  private assertEnabledProvider(providerId: string): {
    manifest: LoadedManifest;
    provider: ProviderSummary;
  } {
    const manifest = this.loadManifest();
    if (!manifest) {
      throw new ProviderRuntimeError(
        'PROVIDERS_NOT_FOUND',
        'Repository valorafilm-providers belum terpasang pada server.',
        503
      );
    }

    if (manifest.disabledIds.has(providerId)) {
      throw new ProviderRuntimeError(
        'PROVIDER_DISABLED',
        `Provider "${providerId}" berstatus nonaktif pada manifest asli dan tidak diizinkan dipanggil.`,
        403
      );
    }

    const provider = manifest.enabledMap.get(providerId);
    if (!provider) {
      throw new ProviderRuntimeError(
        'PROVIDER_NOT_FOUND',
        `Provider "${providerId}" tidak ditemukan pada manifest provider aktif.`,
        404
      );
    }

    return { manifest, provider };
  }

  private async importModule(modulePath: string): Promise<Record<string, unknown>> {
    if (modulePath.endsWith('.cjs') || modulePath.endsWith('.js')) {
      try {
        const mod = requireFromHere(modulePath);
        return (mod && typeof mod === 'object' ? mod : {}) as Record<string, unknown>;
      } catch {
        const imported = await import(pathToFileURL(modulePath).href);
        return imported as Record<string, unknown>;
      }
    }
    const imported = await import(pathToFileURL(modulePath).href);
    return imported as Record<string, unknown>;
  }

  private async loadProviderSubmodule(
    baseDir: string,
    providerId: string,
    moduleName: 'catalog' | 'posts' | 'meta' | 'stream' | 'episodes'
  ): Promise<Record<string, unknown> | null> {
    const candidates = [
      resolveConfinedPath(baseDir, 'dist', providerId, `${moduleName}.js`),
      resolveConfinedPath(baseDir, 'dist', providerId, `${moduleName}.cjs`),
      resolveConfinedPath(baseDir, 'providers', providerId, `${moduleName}.ts`),
      resolveConfinedPath(baseDir, 'providers', providerId, `${moduleName}.js`),
    ];

    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate)) {
        return this.importModule(candidate);
      }
    }

    return null;
  }

  private async getProviderContext(baseDir: string): Promise<ProviderContext> {
    if (this.cachedContext) {
      return this.cachedContext;
    }

    const notes: string[] = [];

    // Load original commonHeaders from dist/headers.js or providers/headers.ts without modifying repo files.
    // Always supply real Node.js axios & cheerio because dist/providerContext.js strips node:* built-ins for React Native.
    let commonHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };

    const headerCandidates = [
      resolveConfinedPath(baseDir, 'dist', 'headers.js'),
      resolveConfinedPath(baseDir, 'dist', 'headers.cjs'),
      resolveConfinedPath(baseDir, 'providers', 'headers.ts'),
      resolveConfinedPath(baseDir, 'providers', 'headers.js'),
    ];

    for (const candidate of headerCandidates) {
      if (candidate && fs.existsSync(candidate)) {
        try {
          const mod = await this.importModule(candidate);
          const candidateHeaders =
            (mod.headers as Record<string, string> | undefined) ||
            (mod.default as Record<string, string> | undefined);
          if (candidateHeaders && typeof candidateHeaders === 'object') {
            commonHeaders = candidateHeaders;
            notes.push('Menggunakan commonHeaders asli dari repository provider.');
            break;
          }
        } catch {
          // Keep default headers
        }
      }
    }

    notes.push(
      'openWebView tidak tersedia pada runtime server web (provider yang membutuhkan WebView native Android tidak didukung di browser).'
    );

    this.contextNotes = notes;
    this.cachedContext = {
      axios: getDohAwareAxios(),
      cheerio,
      commonHeaders,
      Aes: {},
      openWebView: async () => {
        throw new ProviderRuntimeError(
          'WEBVIEW_UNSUPPORTED',
          'Provider ini memerlukan WebView native Android yang tidak tersedia pada runtime server web.',
          501
        );
      },
    };

    return this.cachedContext;
  }

  private async withTimeout<T>(
    task: (signal: AbortSignal) => Promise<T>,
    timeoutMs = this.getTimeoutMs()
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      return await Promise.race([
        task(controller.signal),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener(
            'abort',
            () => {
              reject(
                new ProviderRuntimeError(
                  'PROVIDER_TIMEOUT',
                  'Permintaan ke provider melebihi batas waktu. Silakan coba lagi.',
                  504
                )
              );
            },
            { once: true }
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  public async getCatalogDefinitions(providerId: string): Promise<{
    catalog: CatalogItem[];
    genres: CatalogItem[];
  }> {
    const { manifest } = this.assertEnabledProvider(providerId);
    const mod = await this.loadProviderSubmodule(manifest.baseDir, providerId, 'catalog');

    if (!mod) {
      return { catalog: [], genres: [] };
    }

    const rawCatalog = Array.isArray(mod.catalog) ? mod.catalog : [];
    const rawGenres = Array.isArray(mod.genres) ? mod.genres : [];

    const mapItems = (items: unknown[]): CatalogItem[] =>
      items
        .filter(
          (item): item is { title: string; filter: string } =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as { title?: unknown }).title === 'string' &&
            typeof (item as { filter?: unknown }).filter === 'string'
        )
        .map((item) => ({ title: item.title, filter: item.filter }));

    return {
      catalog: mapItems(rawCatalog),
      genres: mapItems(rawGenres),
    };
  }

  public async getPosts(params: {
    providerId: string;
    filter: string;
    page: number;
  }): Promise<Post[]> {
    const { manifest } = this.assertEnabledProvider(params.providerId);
    const mod = await this.loadProviderSubmodule(manifest.baseDir, params.providerId, 'posts');

    const fn =
      (mod?.getPosts as ((args: Record<string, unknown>) => Promise<Post[]>) | undefined) ||
      (mod?.GetHomePosts as ((args: Record<string, unknown>) => Promise<Post[]>) | undefined);

    if (typeof fn !== 'function') {
      throw new ProviderRuntimeError(
        'CAPABILITY_UNAVAILABLE',
        `Provider "${params.providerId}" tidak menyediakan fungsi katalog (getPosts).`,
        501
      );
    }

    const providerContext = await this.getProviderContext(manifest.baseDir);
    const result = await this.withTimeout((signal) =>
      fn({
        filter: params.filter,
        page: params.page,
        providerValue: params.providerId,
        signal,
        providerContext,
      })
    );

    return Array.isArray(result) ? result : [];
  }

  public async getSearchPosts(params: {
    providerId: string;
    searchQuery: string;
    page: number;
  }): Promise<Post[]> {
    const { manifest } = this.assertEnabledProvider(params.providerId);
    const mod = await this.loadProviderSubmodule(manifest.baseDir, params.providerId, 'posts');

    const fn =
      (mod?.getSearchPosts as ((args: Record<string, unknown>) => Promise<Post[]>) | undefined) ||
      (mod?.GetSearchPosts as ((args: Record<string, unknown>) => Promise<Post[]>) | undefined);

    if (typeof fn !== 'function') {
      throw new ProviderRuntimeError(
        'CAPABILITY_UNAVAILABLE',
        `Provider "${params.providerId}" tidak menyediakan fungsi pencarian (getSearchPosts).`,
        501
      );
    }

    const providerContext = await this.getProviderContext(manifest.baseDir);
    const result = await this.withTimeout((signal) =>
      fn({
        searchQuery: params.searchQuery,
        page: params.page,
        providerValue: params.providerId,
        signal,
        providerContext,
      })
    );

    return Array.isArray(result) ? result : [];
  }

  public async getMeta(params: { providerId: string; link: string }): Promise<Info> {
    const { manifest } = this.assertEnabledProvider(params.providerId);
    const mod = await this.loadProviderSubmodule(manifest.baseDir, params.providerId, 'meta');

    const fn =
      (mod?.getMeta as ((args: Record<string, unknown>) => Promise<Info>) | undefined) ||
      (mod?.GetMetaData as ((args: Record<string, unknown>) => Promise<Info>) | undefined);

    if (typeof fn !== 'function') {
      throw new ProviderRuntimeError(
        'CAPABILITY_UNAVAILABLE',
        `Provider "${params.providerId}" tidak menyediakan fungsi metadata (getMeta).`,
        501
      );
    }

    const providerContext = await this.getProviderContext(manifest.baseDir);
    const result = await this.withTimeout(() =>
      fn({
        link: params.link,
        provider: params.providerId,
        providerContext,
      })
    );

    if (!result || typeof result !== 'object') {
      throw new ProviderRuntimeError(
        'META_EMPTY',
        'Provider tidak mengembalikan metadata untuk konten ini.',
        404
      );
    }

    return result;
  }

  public async getEpisodes(params: { providerId: string; url: string }): Promise<EpisodeLink[]> {
    const { manifest } = this.assertEnabledProvider(params.providerId);
    const mod = await this.loadProviderSubmodule(manifest.baseDir, params.providerId, 'episodes');

    const fn =
      (mod?.getEpisodes as ((args: Record<string, unknown>) => Promise<EpisodeLink[]>) | undefined) ||
      (mod?.GetEpisodeLinks as ((args: Record<string, unknown>) => Promise<EpisodeLink[]>) | undefined);

    if (typeof fn !== 'function') {
      throw new ProviderRuntimeError(
        'EPISODES_UNSUPPORTED',
        `Provider "${params.providerId}" tidak menyediakan modul daftar episode terpisah.`,
        404
      );
    }

    const providerContext = await this.getProviderContext(manifest.baseDir);
    const result = await this.withTimeout(() =>
      fn({
        url: params.url,
        providerContext,
      })
    );

    return Array.isArray(result) ? result : [];
  }

  public async getStream(params: {
    providerId: string;
    link: string;
    type: string;
  }): Promise<Stream[]> {
    const { manifest } = this.assertEnabledProvider(params.providerId);
    const mod = await this.loadProviderSubmodule(manifest.baseDir, params.providerId, 'stream');

    const fn =
      (mod?.getStream as ((args: Record<string, unknown>) => Promise<Stream[]>) | undefined) ||
      (mod?.GetStream as ((args: Record<string, unknown>) => Promise<Stream[]>) | undefined);

    if (typeof fn !== 'function') {
      throw new ProviderRuntimeError(
        'CAPABILITY_UNAVAILABLE',
        `Provider "${params.providerId}" tidak menyediakan fungsi stream (getStream).`,
        501
      );
    }

    const providerContext = await this.getProviderContext(manifest.baseDir);
    const result = await this.withTimeout((signal) =>
      fn({
        link: params.link,
        type: params.type,
        signal,
        providerContext,
      })
    );

    return Array.isArray(result) ? result : [];
  }
}

export const providerRuntime = new ProviderRuntime();
