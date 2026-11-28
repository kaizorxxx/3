import assert from 'assert';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import {
  createProviderAdapterRouter,
  type ProviderRuntimeLike,
} from '../server/providerAdapter.ts';
import { ModerationService } from '../server/moderation/moderationService.ts';
import { buildContentId } from '../server/moderation/metadataAnalyzer.ts';
import { POLICY_VERSION } from '../server/moderation/moderationPolicy.ts';
import type { ArtworkScanVerdict } from '../server/moderation/types.ts';
import type { CatalogItem, EpisodeLink, Info, Post, Stream } from '../server/types.ts';

interface TestResult {
  id: number;
  name: string;
  passed: boolean;
  durationMs: number;
  error?: string;
}

const ADMIN_TEST_PASSWORD = 'ValoraAdminTest#2026!';

function createMockRuntime(overrides?: { failNextCall?: boolean }) {
  const state = {
    failNextCall: Boolean(overrides?.failNextCall),
    searchCallCount: 0,
    episodesCallCount: 0,
    streamsCallCount: 0,
  };

  const approvedPost: Post = {
    title: 'Interstellar Horizon (2024)',
    link: 'https://provider.example.test/movies/interstellar-horizon',
    image: 'https://cdn.example.test/posters/interstellar-horizon.jpg',
    provider: 'mockprov',
  };

  const blockedAdultPost: Post = {
    title: 'Ullu Uncut Hot Erotic Web Series 18+ Full',
    link: 'https://provider.example.test/movies/ullu-uncut-18',
    image: 'https://cdn.example.test/posters/ullu-18.jpg',
    provider: 'mockprov',
  };

  const blockedArtworkPost: Post = {
    title: 'Quiet Harbor Evening',
    link: 'https://provider.example.test/movies/quiet-harbor',
    image: 'https://cdn.example.test/posters/blocked-artwork.svg',
    provider: 'mockprov',
  };

  const missingMetadataPost: Post = {
    title: '?',
    link: 'https://provider.example.test/movies/untitled-99',
    image: '',
    provider: 'mockprov',
  };

  const uncertainPost: Post = {
    title: 'Midnight Secrets Special Feature',
    link: 'https://provider.example.test/movies/midnight-secrets',
    image: 'https://cdn.example.test/posters/midnight-secrets.jpg',
    provider: 'mockprov',
  };

  const restrictedPost: Post = {
    title: 'Dark Alley Slasher (Rated R)',
    link: 'https://provider.example.test/movies/dark-alley',
    image: 'https://cdn.example.test/posters/dark-alley.jpg',
    provider: 'mockprov',
  };

  const allPosts: Post[] = [
    approvedPost,
    blockedAdultPost,
    blockedArtworkPost,
    missingMetadataPost,
    restrictedPost,
  ];

  const metaByLink: Record<string, Info> = {
    [approvedPost.link]: {
      title: approvedPost.title,
      image: approvedPost.image,
      poster: approvedPost.image,
      synopsis:
        'A team of astronauts journeys across a distant star system to discover a new habitable world for humanity.',
      type: 'series',
      tags: ['Sci-Fi', 'Adventure', 'Drama'],
      rating: 'PG-13',
      linkList: [
        {
          title: 'Season 1',
          quality: '1080p',
          episodesLink: 'https://provider.example.test/seasons/interstellar-s1',
          directLinks: [
            {
              title: 'Full Movie Direct',
              link: 'https://provider.example.test/play/interstellar-movie',
              type: 'movie',
            },
          ],
        },
      ],
    },
    [blockedAdultPost.link]: {
      title: blockedAdultPost.title,
      image: blockedAdultPost.image,
      poster: blockedAdultPost.image,
      synopsis: 'Explicit adult erotica and hardcore uncut scenes for 18+ audiences.',
      type: 'series',
      tags: ['Adult', 'Erotic', '18+'],
      rating: 'NC-17',
      linkList: [
        {
          title: 'Season 1',
          episodesLink: 'https://provider.example.test/seasons/ullu-s1',
          directLinks: [
            {
              title: 'Play Adult',
              link: 'https://provider.example.test/play/ullu-ep1',
              type: 'series',
            },
          ],
        },
      ],
    },
    [missingMetadataPost.link]: {
      title: '',
      synopsis: '',
      tags: [],
      linkList: [],
    },
    [uncertainPost.link]: {
      title: uncertainPost.title,
      image: uncertainPost.image,
      synopsis: 'Uncertain mystery plot with sensual seduction undertones and mature themes.',
      type: 'movie',
      tags: ['Drama'],
      rating: 'UNRATED',
      linkList: [],
    },
    [restrictedPost.link]: {
      title: restrictedPost.title,
      image: restrictedPost.image,
      synopsis:
        'A gritty action thriller featuring brutal shootout sequences, bloody gore, drug cartel conflict, and strong profanity.',
      type: 'movie',
      tags: ['Action', 'Crime', 'Gore'],
      rating: 'R',
      linkList: [
        {
          title: 'HD',
          directLinks: [
            {
              title: 'Play Thriller',
              link: 'https://provider.example.test/play/dark-alley',
              type: 'movie',
            },
          ],
        },
      ],
    },
  };

  const episodesByUrl: Record<string, EpisodeLink[]> = {
    'https://provider.example.test/seasons/interstellar-s1': [
      {
        title: 'Episode 1 - Launch',
        link: 'https://provider.example.test/play/interstellar-ep1',
      },
      {
        title: 'Episode 2 - Uncut Porn XXX Bonus Leak',
        link: 'https://provider.example.test/play/interstellar-bad-ep2',
      },
    ],
    'https://provider.example.test/seasons/ullu-s1': [
      {
        title: 'Episode 1',
        link: 'https://provider.example.test/play/ullu-ep1',
      },
    ],
  };

  const streamsByLink: Record<string, Stream[]> = {
    'https://provider.example.test/play/interstellar-movie': [
      {
        server: 'Main CDN',
        link: 'https://media.example.test/streams/interstellar.mp4',
        type: 'mp4',
        quality: '1080p',
      },
    ],
    'https://provider.example.test/play/interstellar-ep1': [
      {
        server: 'Main CDN',
        link: 'https://media.example.test/streams/interstellar-ep1.m3u8',
        type: 'hls',
        quality: '1080p',
      },
    ],
    'https://provider.example.test/play/ullu-ep1': [
      {
        server: 'Adult CDN',
        link: 'https://media.example.test/streams/ullu-ep1.mp4',
        type: 'mp4',
      },
    ],
  };

  const runtime: ProviderRuntimeLike = {
    getStatus: () => ({
      providersReady: true,
      manifestFound: true,
      enabledCount: 1,
      disabledCount: 0,
      totalCount: 1,
      providerContextNotes: [],
      reasonCode: 'READY',
      message: 'Mock provider ready',
    }),
    refresh: () => {},
    getEnabledProviders: () => ({
      status: {
        providersReady: true,
        manifestFound: true,
        enabledCount: 1,
        disabledCount: 0,
        totalCount: 1,
        providerContextNotes: [],
        reasonCode: 'READY',
        message: 'Mock provider ready',
      },
      providers: [{ id: 'mockprov', name: 'Mock Provider', disabled: false }],
    }),
    getCatalogDefinitions: async () => {
      if (state.failNextCall) {
        state.failNextCall = false;
        throw new Error('SIMULATED_PROVIDER_OUTAGE');
      }
      const catalog: CatalogItem[] = [
        { title: 'Latest Movies', filter: 'latest' },
        { title: 'Trending Now', filter: 'trending' },
        { title: '18+ Adult Web Series', filter: 'category/adult-18' },
        { title: 'Ullu Uncut Hot', filter: 'ullu-uncut' },
      ];
      const genres: CatalogItem[] = [
        { title: 'Sci-Fi', filter: 'genre/sci-fi' },
        { title: 'Erotic', filter: 'genre/erotic' },
      ];
      return { catalog, genres };
    },
    getPosts: async () => {
      if (state.failNextCall) {
        state.failNextCall = false;
        throw new Error('SIMULATED_PROVIDER_OUTAGE');
      }
      return allPosts;
    },
    getSearchPosts: async ({ searchQuery }) => {
      state.searchCallCount += 1;
      if (state.failNextCall) {
        state.failNextCall = false;
        throw new Error('SIMULATED_PROVIDER_OUTAGE');
      }
      const q = searchQuery.toLowerCase();
      return allPosts.filter((p) => p.title.toLowerCase().includes(q) || q === 'all');
    },
    getMeta: async ({ link }) => {
      if (state.failNextCall) {
        state.failNextCall = false;
        throw new Error('SIMULATED_PROVIDER_OUTAGE');
      }
      const found = metaByLink[link];
      if (!found) {
        throw new Error('NOT_FOUND');
      }
      return found;
    },
    getEpisodes: async ({ url }) => {
      state.episodesCallCount += 1;
      if (state.failNextCall) {
        state.failNextCall = false;
        throw new Error('SIMULATED_PROVIDER_OUTAGE');
      }
      return episodesByUrl[url] || [];
    },
    getStream: async ({ link }) => {
      state.streamsCallCount += 1;
      if (state.failNextCall) {
        state.failNextCall = false;
        throw new Error('SIMULATED_PROVIDER_OUTAGE');
      }
      return streamsByLink[link] || [];
    },
  };

  return {
    runtime,
    state,
    fixtures: {
      approvedPost,
      blockedAdultPost,
      blockedArtworkPost,
      missingMetadataPost,
      uncertainPost,
      restrictedPost,
    },
  };
}

async function mockArtworkScanner(urls: string[]): Promise<ArtworkScanVerdict> {
  for (const url of urls) {
    if (url.includes('blocked-artwork') || url.endsWith('.svg')) {
      return {
        safe: false,
        prohibited: true,
        flags: ['explicit_nudity'],
        reason: 'BLOCKED_ARTWORK_DETECTED',
        scannedUrls: urls.length,
      };
    }
  }
  return {
    safe: true,
    prohibited: false,
    flags: [],
    reason: null,
    scannedUrls: urls.length,
  };
}

async function createTestHarness(options: { autoStartWorker?: boolean; dbPath?: string } = {}) {
  const mock = createMockRuntime();
  const moderation = new ModerationService({
    dbPath: options.dbPath ?? ':memory:',
    autoStartWorker: options.autoStartWorker ?? true,
    artworkScanner: mockArtworkScanner,
    batchSize: 16,
    workerConcurrency: 4,
  });

  const app = express();
  app.use('/api', createProviderAdapterRouter({ moderation, runtime: mock.runtime }));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to start test HTTP server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const reqJson = async (
    urlPath: string,
    init?: { method?: string; body?: unknown; token?: string }
  ) => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (init?.body !== undefined) headers['Content-Type'] = 'application/json';
    if (init?.token) headers.Authorization = `Bearer ${init.token}`;
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: init?.method ?? 'GET',
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  };

  const close = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    moderation.close();
  };

  return { baseUrl, moderation, mock, reqJson, close };
}

async function main() {
  process.env.ADMIN_MODERATION_PASSWORD = ADMIN_TEST_PASSWORD;
  const results: TestResult[] = [];

  const runTest = async (id: number, name: string, fn: () => Promise<void>) => {
    const t0 = Date.now();
    try {
      await fn();
      results.push({ id, name, passed: true, durationMs: Date.now() - t0 });
      console.log(`  [PASS] #${id} ${name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({ id, name, passed: false, durationMs: Date.now() - t0, error: msg });
      console.error(`  [FAIL] #${id} ${name} -> ${msg}`);
    }
  };

  console.log('\n=== Valora Film / Simply — Strict Global Content Moderation Test Suite ===\n');

  // Test 1: Approved content appears
  await runTest(1, 'Approved content appears across catalog, meta, episodes, and streams', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      // Cold pass ingests & queues clean item (fail-closed initially)
      const cold = await h.reqJson('/api/catalog?provider=mockprov');
      assert.strictEqual(cold.status, 200);
      assert.strictEqual(cold.json.posts.length, 0, 'Cold unreviewed posts must not appear');

      await h.moderation.waitForQueueDrain();

      // Warm pass returns ONLY approved item
      const warm = await h.reqJson('/api/catalog?provider=mockprov');
      assert.strictEqual(warm.status, 200);
      assert.strictEqual(warm.json.posts.length, 1);
      assert.strictEqual(warm.json.posts[0].link, h.mock.fixtures.approvedPost.link);

      // Meta returns 200 for approved item and registers child links
      const meta = await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}`
      );
      assert.strictEqual(meta.status, 200);
      assert.strictEqual(meta.json.meta.title, h.mock.fixtures.approvedPost.title);

      // Episodes returns 200 with safe episodes only
      const eps = await h.reqJson(
        `/api/episodes?provider=mockprov&url=${encodeURIComponent(
          'https://provider.example.test/seasons/interstellar-s1'
        )}&contentLink=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}`
      );
      assert.strictEqual(eps.status, 200);
      assert.strictEqual(eps.json.episodes.length, 1);
      assert.strictEqual(eps.json.episodes[0].title, 'Episode 1 - Launch');

      // Streams returns 200 for approved episode
      const streams = await h.reqJson(
        `/api/streams?provider=mockprov&link=${encodeURIComponent(
          'https://provider.example.test/play/interstellar-ep1'
        )}&contentLink=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}&type=series`
      );
      assert.strictEqual(streams.status, 200);
      assert.strictEqual(streams.json.streams.length, 1);
    } finally {
      await h.close();
    }
  });

  // Test 2: Blocked content never appears
  await runTest(2, 'Blocked content (metadata & artwork) never appears anywhere', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      await h.reqJson('/api/catalog?provider=mockprov');
      await h.moderation.waitForQueueDrain();

      const catalog = await h.reqJson('/api/catalog?provider=mockprov');
      const links = catalog.json.posts.map((p: Post) => p.link);
      assert.ok(!links.includes(h.mock.fixtures.blockedAdultPost.link));
      assert.ok(!links.includes(h.mock.fixtures.blockedArtworkPost.link));

      const adultMeta = await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.blockedAdultPost.link)}`
      );
      assert.strictEqual(adultMeta.status, 403);
      assert.strictEqual(adultMeta.json.code, 'CONTENT_BLOCKED');
    } finally {
      await h.close();
    }
  });

  // Test 3: Pending content never appears
  await runTest(3, 'Pending content (pending_review) never appears in public responses', async () => {
    const h = await createTestHarness({ autoStartWorker: false });
    try {
      const cat = await h.reqJson('/api/catalog?provider=mockprov');
      assert.strictEqual(cat.status, 200);
      assert.strictEqual(cat.json.posts.length, 0);
      assert.ok(cat.json.moderation.pendingCount >= 1);

      const meta = await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}`
      );
      assert.strictEqual(meta.status, 202);
      assert.strictEqual(meta.json.code, 'CONTENT_PENDING_MODERATION');

      const eps = await h.reqJson(
        `/api/episodes?provider=mockprov&url=${encodeURIComponent(
          'https://provider.example.test/seasons/interstellar-s1'
        )}&contentLink=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}`
      );
      assert.strictEqual(eps.status, 202);

      const streams = await h.reqJson(
        `/api/streams?provider=mockprov&link=${encodeURIComponent(
          'https://provider.example.test/play/interstellar-movie'
        )}&contentLink=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}&type=movie`
      );
      assert.strictEqual(streams.status, 202);
    } finally {
      await h.close();
    }
  });

  // Test 4: Unknown / uncertain / restricted content remains hidden
  await runTest(4, 'Unknown, uncertain, and restricted content remains hidden under default policy', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      const uncertainMeta = await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.uncertainPost.link)}`
      );
      assert.strictEqual(uncertainMeta.status, 202, 'Uncertain sensual metadata must stay pending_review');

      const restrictedMeta = await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.restrictedPost.link)}`
      );
      assert.strictEqual(restrictedMeta.status, 403, 'Restricted graphic violence/R-rated must stay hidden under general_safe');

      await h.moderation.waitForQueueDrain();

      const recheckUncertain = await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.uncertainPost.link)}`
      );
      assert.strictEqual(recheckUncertain.status, 202, 'Uncertain item must not auto-approve');
    } finally {
      await h.close();
    }
  });

  // Test 5: Search excludes blocked content & blocks adult search queries
  await runTest(5, 'Search excludes blocked content and blocks adult search queries', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      await h.reqJson('/api/catalog?provider=mockprov');
      await h.moderation.waitForQueueDrain();

      const searchAll = await h.reqJson('/api/search?provider=mockprov&q=all');
      assert.strictEqual(searchAll.status, 200);
      assert.strictEqual(searchAll.json.posts.length, 1);
      assert.strictEqual(searchAll.json.posts[0].link, h.mock.fixtures.approvedPost.link);

      const callsBeforeAdultQuery = h.mock.state.searchCallCount;
      const adultQuery = await h.reqJson('/api/search?provider=mockprov&q=ullu+erotic+porn');
      assert.strictEqual(adultQuery.status, 200);
      assert.strictEqual(adultQuery.json.posts.length, 0);
      assert.strictEqual(adultQuery.json.moderation.blockedQuery, true);
      assert.strictEqual(
        h.mock.state.searchCallCount,
        callsBeforeAdultQuery,
        'Blocked search query must short-circuit before calling provider'
      );
    } finally {
      await h.close();
    }
  });

  // Test 6: Catalog strips blocked categories/genres & rejects blocked filters
  await runTest(6, 'Catalog excludes blocked items, strips adult categories, and rejects adult filters', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      await h.reqJson('/api/catalog?provider=mockprov');
      await h.moderation.waitForQueueDrain();

      const cat = await h.reqJson('/api/catalog?provider=mockprov');
      assert.strictEqual(cat.status, 200);
      assert.ok(
        cat.json.catalog.every((c: CatalogItem) => !/18\+|adult|ullu|uncut/i.test(`${c.title} ${c.filter}`)),
        'Adult catalog categories must be stripped'
      );
      assert.ok(
        cat.json.genres.every((g: CatalogItem) => !/erotic|adult/i.test(`${g.title} ${g.filter}`)),
        'Adult genre filters must be stripped'
      );

      const blockedFilter = await h.reqJson('/api/catalog?provider=mockprov&filter=category/adult-18');
      assert.strictEqual(blockedFilter.status, 403);
      assert.strictEqual(blockedFilter.json.code, 'CONTENT_BLOCKED');
    } finally {
      await h.close();
    }
  });

  // Test 7: Homepage & saved personal lists exclude blocked content
  await runTest(7, 'Homepage feed & personal Watchlist/History batch validation exclude blocked content', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      await h.reqJson('/api/catalog?provider=mockprov');
      await h.moderation.waitForQueueDrain();

      const home = await h.reqJson('/api/catalog?provider=mockprov&page=1&limit=24');
      assert.strictEqual(home.status, 200);
      assert.strictEqual(home.json.posts.length, 1);

      const batch = await h.reqJson('/api/moderation/validate-batch', {
        method: 'POST',
        body: {
          items: [
            { provider: 'mockprov', link: h.mock.fixtures.approvedPost.link },
            { provider: 'mockprov', link: h.mock.fixtures.blockedAdultPost.link },
            { provider: 'mockprov', link: h.mock.fixtures.missingMetadataPost.link },
            { provider: 'mockprov', link: 'https://provider.example.test/movies/never-seen' },
          ],
        },
      });
      assert.strictEqual(batch.status, 200);
      assert.strictEqual(batch.json.results[`mockprov::${h.mock.fixtures.approvedPost.link}`].allowed, true);
      assert.strictEqual(batch.json.results[`mockprov::${h.mock.fixtures.blockedAdultPost.link}`].allowed, false);
      assert.strictEqual(batch.json.results[`mockprov::${h.mock.fixtures.missingMetadataPost.link}`].allowed, false);
      assert.strictEqual(
        batch.json.results['mockprov::https://provider.example.test/movies/never-seen'].allowed,
        false
      );
    } finally {
      await h.close();
    }
  });

  // Test 8: Recommendations / Trending / Popular / Latest exclude blocked content
  await runTest(8, 'Recommendations, trending, popular, and latest endpoints exclude blocked content', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      await h.reqJson('/api/catalog?provider=mockprov');
      await h.moderation.waitForQueueDrain();

      for (const endpoint of ['/api/recommendations', '/api/trending', '/api/popular', '/api/latest']) {
        const res = await h.reqJson(`${endpoint}?provider=mockprov`);
        assert.strictEqual(res.status, 200, `${endpoint} must return 200`);
        assert.strictEqual(res.json.posts.length, 1, `${endpoint} must only include approved content`);
        assert.strictEqual(res.json.posts[0].link, h.mock.fixtures.approvedPost.link);
      }
    } finally {
      await h.close();
    }
  });

  // Test 9: Episode endpoints reject blocked/unverified content & strip bad episodes
  await runTest(9, 'Episode endpoints reject blocked/unverified content and filter adult episodes', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      await h.reqJson('/api/catalog?provider=mockprov');
      await h.moderation.waitForQueueDrain();
      await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.blockedAdultPost.link)}`
      );

      const callsBefore = h.mock.state.episodesCallCount;
      const blockedEps = await h.reqJson(
        `/api/episodes?provider=mockprov&url=${encodeURIComponent(
          'https://provider.example.test/seasons/ullu-s1'
        )}&contentLink=${encodeURIComponent(h.mock.fixtures.blockedAdultPost.link)}`
      );
      assert.strictEqual(blockedEps.status, 403);
      assert.strictEqual(h.mock.state.episodesCallCount, callsBefore, 'Must not call provider for blocked episodes');

      const unknownEps = await h.reqJson(
        `/api/episodes?provider=mockprov&url=${encodeURIComponent(
          'https://provider.example.test/seasons/never-reviewed'
        )}`
      );
      assert.strictEqual(unknownEps.status, 403);

      // Approved series with 1 clean episode + 1 adult bonus episode -> bad episode filtered out & persisted blocked
      await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}`
      );
      const safeEps = await h.reqJson(
        `/api/episodes?provider=mockprov&url=${encodeURIComponent(
          'https://provider.example.test/seasons/interstellar-s1'
        )}&contentLink=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}`
      );
      assert.strictEqual(safeEps.status, 200);
      assert.strictEqual(safeEps.json.episodes.length, 1);

      // Attempting to stream the filtered adult episode directly must fail with 403!
      const badEpStream = await h.reqJson(
        `/api/streams?provider=mockprov&link=${encodeURIComponent(
          'https://provider.example.test/play/interstellar-bad-ep2'
        )}&contentLink=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}&type=series`
      );
      assert.strictEqual(badEpStream.status, 403);
      assert.strictEqual(badEpStream.json.code, 'CONTENT_BLOCKED');
    } finally {
      await h.close();
    }
  });

  // Test 10: Stream endpoints reject blocked/unverified content & revoke live relay tokens
  await runTest(10, 'Stream endpoints reject blocked/unverified content and revoke live stream tokens', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      await h.reqJson('/api/catalog?provider=mockprov');
      await h.moderation.waitForQueueDrain();
      await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.blockedAdultPost.link)}`
      );

      const callsBefore = h.mock.state.streamsCallCount;
      const blockedStream = await h.reqJson(
        `/api/streams?provider=mockprov&link=${encodeURIComponent(
          'https://provider.example.test/play/ullu-ep1'
        )}&contentLink=${encodeURIComponent(h.mock.fixtures.blockedAdultPost.link)}&type=series`
      );
      assert.strictEqual(blockedStream.status, 403);
      assert.strictEqual(h.mock.state.streamsCallCount, callsBefore, 'Must not resolve streams for blocked content');

      const unknownStream = await h.reqJson(
        `/api/streams?provider=mockprov&link=${encodeURIComponent(
          'https://provider.example.test/play/unverified-link'
        )}&type=movie`
      );
      assert.strictEqual(unknownStream.status, 403);
    } finally {
      await h.close();
    }
  });

  // Test 11: Cache invalidation immediately removes previously approved content when blocked
  await runTest(11, 'Cache invalidation removes previously approved content immediately upon block', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      await h.reqJson('/api/catalog?provider=mockprov');
      await h.moderation.waitForQueueDrain();

      // Warm catalog, search, meta, and issue stream token
      const catBefore = await h.reqJson('/api/catalog?provider=mockprov');
      assert.strictEqual(catBefore.json.posts.length, 1);

      const searchBefore = await h.reqJson('/api/search?provider=mockprov&q=interstellar');
      assert.strictEqual(searchBefore.json.posts.length, 1);

      const metaBefore = await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}`
      );
      assert.strictEqual(metaBefore.status, 200);

      const streamBefore = await h.reqJson(
        `/api/streams?provider=mockprov&link=${encodeURIComponent(
          'https://provider.example.test/play/interstellar-movie'
        )}&contentLink=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}&type=movie`
      );
      assert.strictEqual(streamBefore.status, 200);
      const relayPath: string = streamBefore.json.streams[0].link;
      assert.ok(relayPath.startsWith('/api/proxy/stream/'));

      // Admin logs in and blocks the previously approved content
      const login = await h.reqJson('/api/admin/auth/login', {
        method: 'POST',
        body: { password: ADMIN_TEST_PASSWORD },
      });
      assert.strictEqual(login.status, 200);
      const token = login.json.token as string;
      const contentId = buildContentId('mockprov', h.mock.fixtures.approvedPost.link);

      const blockRes = await h.reqJson(
        `/api/admin/moderation/records/${encodeURIComponent(contentId)}/block`,
        {
          method: 'POST',
          token,
          body: { reason: 'Emergency compliance takedown' },
        }
      );
      assert.strictEqual(blockRes.status, 200);

      // Verify immediate disappearance across ALL endpoints + revoked media relay token
      const catAfter = await h.reqJson('/api/catalog?provider=mockprov');
      assert.strictEqual(catAfter.json.posts.length, 0);

      const searchAfter = await h.reqJson('/api/search?provider=mockprov&q=interstellar');
      assert.strictEqual(searchAfter.json.posts.length, 0);

      const metaAfter = await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}`
      );
      assert.strictEqual(metaAfter.status, 403);

      const streamAfter = await h.reqJson(
        `/api/streams?provider=mockprov&link=${encodeURIComponent(
          'https://provider.example.test/play/interstellar-movie'
        )}&contentLink=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}&type=movie`
      );
      assert.strictEqual(streamAfter.status, 403);

      // Previously issued relay token must now be revoked (404 or 403, never 200)
      const relayAfter = await h.reqJson(relayPath);
      assert.ok(
        relayAfter.status === 403 || relayAfter.status === 404,
        `Revoked relay token must be rejected, got ${relayAfter.status}`
      );
    } finally {
      await h.close();
    }
  });

  // Test 12: Provider failures do not bypass moderation
  await runTest(12, 'Provider failures fail-closed and never bypass moderation', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      h.mock.state.failNextCall = true;
      const catFail = await h.reqJson('/api/catalog?provider=mockprov');
      assert.strictEqual(catFail.status, 502);
      assert.strictEqual(catFail.json.ok, false);
      assert.strictEqual(catFail.json.code, 'PROVIDER_REQUEST_FAILED');
      assert.strictEqual(catFail.json.posts, undefined);

      h.mock.state.failNextCall = true;
      const metaFail = await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.approvedPost.link)}`
      );
      assert.strictEqual(metaFail.status, 502);
      assert.strictEqual(metaFail.json.ok, false);
    } finally {
      await h.close();
    }
  });

  // Test 13: Missing metadata defaults to pending_review and stays hidden
  await runTest(13, 'Missing metadata defaults to pending_review and remains hidden after worker drain', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      await h.reqJson('/api/catalog?provider=mockprov');
      await h.moderation.waitForQueueDrain();

      const cat = await h.reqJson('/api/catalog?provider=mockprov');
      assert.ok(
        !cat.json.posts.some((p: Post) => p.link === h.mock.fixtures.missingMetadataPost.link),
        'Missing metadata item must remain hidden in catalog'
      );

      const missingId = buildContentId('mockprov', h.mock.fixtures.missingMetadataPost.link);
      const record = h.moderation.repository.getById(missingId);
      assert.ok(record, 'Missing metadata record must be persisted');
      assert.strictEqual(record.moderation_status, 'pending_review');

      const missingMeta = await h.reqJson(
        `/api/meta?provider=mockprov&link=${encodeURIComponent(h.mock.fixtures.missingMetadataPost.link)}`
      );
      assert.strictEqual(missingMeta.status, 202);
    } finally {
      await h.close();
    }
  });

  // Test 14: Unauthorized users cannot modify moderation decisions + immutable policy floor
  await runTest(14, 'Unauthorized requests are rejected (401) and admin override cannot unlock prohibited adult content (403)', async () => {
    const h = await createTestHarness({ autoStartWorker: true });
    try {
      await h.reqJson('/api/catalog?provider=mockprov');
      await h.moderation.waitForQueueDrain();

      const adultId = buildContentId('mockprov', h.mock.fixtures.blockedAdultPost.link);
      const missingId = buildContentId('mockprov', h.mock.fixtures.missingMetadataPost.link);

      // Unauthenticated attempts must return 401
      const noAuthList = await h.reqJson('/api/admin/moderation/records');
      assert.strictEqual(noAuthList.status, 401);

      const noAuthApprove = await h.reqJson(
        `/api/admin/moderation/records/${encodeURIComponent(missingId)}/approve`,
        { method: 'POST', body: {} }
      );
      assert.strictEqual(noAuthApprove.status, 401);

      const badTokenBlock = await h.reqJson('/api/admin/moderation/emergency-block', {
        method: 'POST',
        token: 'forged.token.value',
        body: { contentId: missingId },
      });
      assert.strictEqual(badTokenBlock.status, 401);

      const wrongPassLogin = await h.reqJson('/api/admin/auth/login', {
        method: 'POST',
        body: { password: 'WrongPassword123!' },
      });
      assert.strictEqual(wrongPassLogin.status, 401);

      // Valid admin login
      const login = await h.reqJson('/api/admin/auth/login', {
        method: 'POST',
        body: { password: ADMIN_TEST_PASSWORD },
      });
      assert.strictEqual(login.status, 200);
      const token = login.json.token as string;

      // Immutable safety floor: admin CANNOT approve prohibited adult/sexual content
      const overrideAdult = await h.reqJson(
        `/api/admin/moderation/records/${encodeURIComponent(adultId)}/approve`,
        { method: 'POST', token, body: { note: 'Attempted override' } }
      );
      assert.strictEqual(overrideAdult.status, 403);
      assert.strictEqual(overrideAdult.json.code, 'POLICY_OVERRIDE_FORBIDDEN');

      // Admin CAN approve eligible non-prohibited pending item, and audit trail is recorded
      const approveEligible = await h.reqJson(
        `/api/admin/moderation/records/${encodeURIComponent(missingId)}/approve`,
        { method: 'POST', token, body: { note: 'Verified safe documentary short' } }
      );
      assert.strictEqual(approveEligible.status, 200);

      const detail = await h.reqJson(
        `/api/admin/moderation/records/${encodeURIComponent(missingId)}`,
        { token }
      );
      assert.strictEqual(detail.status, 200);
      assert.strictEqual(detail.json.record.moderation_status, 'approved');
      assert.ok(
        detail.json.history.some((entry: { action: string }) => entry.action === 'admin_approve'),
        'Admin approval must be logged in moderation_audit_logs'
      );
    } finally {
      await h.close();
    }
  });

  // Test 15: Legacy SQLite V1 -> V2 Migration + Cache Cleanup & Re-evaluation
  await runTest(15, 'Automatic V1 -> V2 SQLite migration re-evaluates legacy rows and preserves blocked rows', async () => {
    const baseDataDir = path.join(process.cwd(), 'data');
    fs.mkdirSync(baseDataDir, { recursive: true });
    const tmpDir = fs.mkdtempSync(path.join(baseDataDir, '.test-mig-'));
    const dbPath = path.join(tmpDir, 'legacy.db');
    try {
      // Seed a legacy V1 schema database
      const legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        CREATE TABLE content_moderation (
          content_id TEXT PRIMARY KEY,
          provider_id TEXT NOT NULL,
          link TEXT NOT NULL,
          title TEXT NOT NULL,
          image_url TEXT NOT NULL,
          metadata_version TEXT NOT NULL,
          moderation_status TEXT NOT NULL,
          moderation_reason TEXT,
          artwork_checked INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
      const now = Date.now();
      legacyDb
        .prepare(
          `INSERT INTO content_moderation
            (content_id, provider_id, link, title, image_url, metadata_version, moderation_status, moderation_reason, artwork_checked, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'mockprov:legacy1',
          'mockprov',
          'https://provider.example.test/movies/legacy-safe',
          'Legacy Safe Movie',
          'https://cdn.example.test/posters/legacy.jpg',
          'oldhash1',
          'approved',
          null,
          1,
          now,
          now
        );
      legacyDb
        .prepare(
          `INSERT INTO content_moderation
            (content_id, provider_id, link, title, image_url, metadata_version, moderation_status, moderation_reason, artwork_checked, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'mockprov:legacy2',
          'mockprov',
          'https://provider.example.test/movies/legacy-blocked',
          'Legacy Adult Movie',
          '',
          'oldhash2',
          'blocked',
          'BLOCKED_METADATA_ADULT',
          0,
          now,
          now
        );
      legacyDb.close();

      // Open with new ModerationService -> must automatically migrate V1 -> V2
      const h = await createTestHarness({ dbPath, autoStartWorker: false });
      try {
        assert.strictEqual(h.moderation.repository.migrationSummary.migratedFromV1, true);
        assert.strictEqual(h.moderation.repository.migrationSummary.recheckMarkedRows, 1);

        const safeId = buildContentId('mockprov', 'https://provider.example.test/movies/legacy-safe');
        const blockedId = buildContentId(
          'mockprov',
          'https://provider.example.test/movies/legacy-blocked'
        );

        const migratedSafe = h.moderation.repository.getById(safeId);
        const migratedBlocked = h.moderation.repository.getById(blockedId);

        assert.ok(migratedSafe, 'Legacy safe row must be migrated');
        assert.strictEqual(
          migratedSafe.moderation_status,
          'needs_recheck',
          'Legacy approved row must be hidden as needs_recheck until re-evaluated under new policy'
        );
        assert.ok(migratedBlocked, 'Legacy blocked row must be migrated');
        assert.strictEqual(migratedBlocked.moderation_status, 'blocked');
        assert.strictEqual(migratedBlocked.policy_version, POLICY_VERSION);

        // Verify admin cache cleanup endpoint works
        const login = await h.reqJson('/api/admin/auth/login', {
          method: 'POST',
          body: { password: ADMIN_TEST_PASSWORD },
        });
        const cleanup = await h.reqJson('/api/admin/moderation/cleanup-cache', {
          method: 'POST',
          token: login.json.token,
        });
        assert.strictEqual(cleanup.status, 200);
        assert.strictEqual(cleanup.json.ok, true);
      } finally {
        await h.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;

  console.log(`\nSummary: ${passedCount}/${results.length} passed, ${failedCount} failed.\n`);
  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

void main();
