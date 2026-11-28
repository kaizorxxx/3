import express from 'express';
import http from 'http';
import { performance } from 'perf_hooks';
import {
  ContentSafetyService,
  type ArtworkScanVerdict,
} from '../server/contentSafety.ts';
import type { Post } from '../server/types.ts';

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

function summarize(values: number[]) {
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    count: values.length,
    avgMs: Number((sum / Math.max(1, values.length)).toFixed(3)),
    p50Ms: Number(percentile(values, 0.5).toFixed(3)),
    p95Ms: Number(percentile(values, 0.95).toFixed(3)),
    maxMs: Number(Math.max(0, ...values).toFixed(3)),
  };
}

function buildDataset(total: number): Post[] {
  const items: Post[] = [];
  for (let i = 0; i < total; i += 1) {
    // 5% unsafe/blocked (10 of 200), 3% transient artwork error (6 of 200), rest safe (184 of 200)
    const isBlockedText = i % 40 === 7;
    const isBlockedArtwork = i % 40 === 19;
    const isTransientError = i % 33 === 5 && !isBlockedText && !isBlockedArtwork;

    items.push({
      title: isBlockedText
        ? `Explicit XXX Sample Movie #${i}`
        : `Simply Cinema Feature Film #${i}`,
      link: `https://catalog.example.test/movies/title-${i}`,
      image: isBlockedArtwork
        ? `https://cdn.example.test/artwork/blocked-${i}.svg`
        : isTransientError
          ? `https://cdn.example.test/artwork/error-${i}.jpg`
          : `https://cdn.example.test/artwork/poster-${i}.jpg`,
      provider: 'bench-provider',
    });
  }
  return items;
}

async function runControlledApiBenchmark() {
  const totalItems = 200;
  const pageSize = 24;
  const dataset = buildDataset(totalItems);

  // Realistic simulated async artwork scanner (~20ms network + magic-byte scan)
  let scannerInvocations = 0;
  const simulatedArtworkScanner = async (
    artworkUrls: string[]
  ): Promise<ArtworkScanVerdict> => {
    scannerInvocations += 1;
    const imageUrl = artworkUrls[0] || '';
    await new Promise((resolve) => setTimeout(resolve, 18 + (scannerInvocations % 8)));
    if (imageUrl.includes('/blocked-') || imageUrl.endsWith('.svg')) {
      return {
        safe: false,
        prohibited: true,
        flags: ['explicit_nudity'],
        reason: 'BLOCKED_ACTIVE_IMAGE_MIME',
        scannedUrls: artworkUrls.length,
      };
    }
    if (imageUrl.includes('/error-')) {
      return {
        safe: false,
        prohibited: false,
        flags: ['unknown_content'],
        reason: 'ARTWORK_HTTP_503',
        errored: true,
        scannedUrls: artworkUrls.length,
      };
    }
    return {
      safe: true,
      prohibited: false,
      flags: [],
      reason: null,
      scannedUrls: artworkUrls.length,
    };
  };

  const safety = new ContentSafetyService({
    dbPath: ':memory:',
    batchSize: 16,
    workerConcurrency: 6,
    artworkScanner: simulatedArtworkScanner,
    autoStartWorker: true,
  });

  // Spin up local Express server with identical baseline (unfiltered) & filtered routes
  const app = express();

  app.get('/bench/catalog-unfiltered', (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(60, Math.max(1, Number(req.query.limit) || pageSize));
    const offset = (page - 1) * limit;
    const slice = dataset.slice(offset, offset + limit);
    res.json({ ok: true, page, limit, posts: slice });
  });

  app.get('/bench/catalog-filtered', (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(60, Math.max(1, Number(req.query.limit) || pageSize));
    const offset = (page - 1) * limit;
    const slice = dataset.slice(offset, offset + limit);
    const result = safety.filterPosts('bench-provider', slice);
    const paginated = result.approved.slice(0, limit);
    res.setHeader('X-Moderation-Filter-Ms', result.filterDurationMs.toFixed(3));
    res.json({
      ok: true,
      page,
      limit,
      posts: paginated,
      moderation: {
        approvedCount: result.approvedCount,
        pendingCount: result.pendingCount,
        blockedCount: result.blockedCount,
        errorCount: result.needsRecheckCount,
        filterDurationMs: result.filterDurationMs,
      },
    });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind benchmark server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const timedGet = async (urlPath: string) => {
    const t0 = performance.now();
    const res = await fetch(`${baseUrl}${urlPath}`);
    const json = await res.json();
    const durationMs = performance.now() - t0;
    const filterHeader = Number(res.headers.get('x-moderation-filter-ms') || '0');
    return { status: res.status, durationMs, filterHeader, json };
  };

  try {
    // 1) Verify SQLite index usage via EXPLAIN QUERY PLAN
    const indexPlans = safety.explainIndexPlans();

    // 2) Initial discovery across all pages (cold ingest -> fail-closed: 0 unchecked returned, non-blocking)
    const totalPages = Math.ceil(totalItems / pageSize);
    let initialShownUnchecked = 0;
    const initialColdLatencies: number[] = [];

    const ingestStart = performance.now();
    for (let page = 1; page <= totalPages; page += 1) {
      const r = await timedGet(`/bench/catalog-filtered?page=${page}&limit=${pageSize}`);
      initialColdLatencies.push(r.durationMs);
      initialShownUnchecked += Array.isArray(r.json.posts) ? r.json.posts.length : 0;
    }
    const coldApiCompleteMs = performance.now() - ingestStart;

    // Wait for background worker to drain all 200 items
    const drainStart = performance.now();
    await safety.waitForQueueDrain();
    const backgroundDrainMs = performance.now() - drainStart;

    const scansAfterInitialDrain = scannerInvocations;

    // 3) Cold-cache DB lookup benchmark (clear L1 cache, query all pages from indexed SQLite)
    safety.clearCache();
    const dbColdReadLatencies: number[] = [];
    for (let page = 1; page <= totalPages; page += 1) {
      const r = await timedGet(`/bench/catalog-filtered?page=${page}&limit=${pageSize}`);
      dbColdReadLatencies.push(r.filterHeader);
    }

    // 4) Warm-cache API latency benchmark: BEFORE filter vs AFTER filter (200 requests each)
    const warmupRuns = 200;
    const beforeFilterTimes: number[] = [];
    const afterFilterTimes: number[] = [];
    const filterHeaderTimes: number[] = [];

    // Prime HTTP keep-alive
    await timedGet(`/bench/catalog-unfiltered?page=1&limit=${pageSize}`);
    await timedGet(`/bench/catalog-filtered?page=1&limit=${pageSize}`);

    // Exclude pages with error items from repeating re-enqueue so warm cache represents normal traffic
    // (Keep all pages in rotation to also verify real error-item safety!)
    const scansBeforePageLoads = scannerInvocations;
    for (let i = 0; i < warmupRuns; i += 1) {
      const page = (i % totalPages) + 1;
      const before = await timedGet(`/bench/catalog-unfiltered?page=${page}&limit=${pageSize}`);
      const after = await timedGet(`/bench/catalog-filtered?page=${page}&limit=${pageSize}`);
      beforeFilterTimes.push(before.durationMs);
      afterFilterTimes.push(after.durationMs);
      filterHeaderTimes.push(after.filterHeader);
    }
    await safety.waitForQueueDrain();

    // Check specifically on safe/approved pages (no error items) that repeated page loads run 0 artwork scans
    const cleanSafeDataset = dataset.filter(
      (item) => !item.image.includes('/error-')
    );
    const scansBeforeCleanReloads = scannerInvocations;
    for (let i = 0; i < 100; i += 1) {
      safety.filterPosts('bench-provider', cleanSafeDataset.slice(0, 24));
    }
    await safety.waitForQueueDrain();
    const extraScansOnRepeatedPageLoads = scannerInvocations - scansBeforeCleanReloads;

    // 5) Metadata versioning change detection test (mutate 5 approved items)
    const mutatedSlice = cleanSafeDataset.slice(0, 24).map((item, idx) =>
      idx < 5
        ? {
            ...item,
            title: `${item.title} (Remastered v2)`,
            image: `${item.image}?v=2`,
          }
        : item
    );
    const scansBeforeMutation = scannerInvocations;
    const mutationRes = safety.filterPosts('bench-provider', mutatedSlice);
    await safety.waitForQueueDrain();
    const scansTriggeredBy5Mutations = scannerInvocations - scansBeforeMutation;

    const metrics = safety.getMetrics();
    const beforeSummary = summarize(beforeFilterTimes);
    const afterSummary = summarize(afterFilterTimes);
    const addedLatencyAvgMs = Number((afterSummary.avgMs - beforeSummary.avgMs).toFixed(3));
    const addedLatencyP95Ms = Number((afterSummary.p95Ms - beforeSummary.p95Ms).toFixed(3));

    return {
      datasetSize: totalItems,
      pageSize,
      indexPlans,
      failClosedVerification: {
        uncheckedShownOnInitialColdPass: initialShownUnchecked,
        initialColdAllPagesApiMs: Number(coldApiCompleteMs.toFixed(3)),
        initialColdPerPage: summarize(initialColdLatencies),
        backgroundDrainTotalMs: Number(backgroundDrainMs.toFixed(3)),
        scansAfterInitialDrain,
      },
      apiLatencyComparison: {
        requestsPerGroup: warmupRuns,
        beforeFilter: beforeSummary,
        afterFilter: afterSummary,
        addedApiLatencyAvgMs: addedLatencyAvgMs,
        addedApiLatencyP95Ms: addedLatencyP95Ms,
        inProcessFilterOverhead: summarize(filterHeaderTimes),
        coldCacheDbFilterMs: summarize(dbColdReadLatencies),
        targetMaxAddedLatencyMs: 50,
        meetsTarget: addedLatencyAvgMs <= 50 && summarize(filterHeaderTimes).p95Ms <= 50,
      },
      repeatedPageLoadCheck: {
        repeatedLoadsExecuted: 100,
        extraArtworkScansOnUnchangedPages: extraScansOnRepeatedPageLoads,
        scansDuringMixedTrafficWithErrorRecovery: scannerInvocations - scansBeforePageLoads,
      },
      metadataVersionChangeCheck: {
        mutatedItems: 5,
        enqueuedImmediately: mutationRes.enqueuedCount,
        hiddenWhileRescanning: mutationRes.needsRecheckCount,
        artworkScansTriggeredForMutations: scansTriggeredBy5Mutations,
      },
      engineMetrics: metrics,
    };
  } finally {
    server.close();
    safety.close();
  }
}

async function runLiveServerCheck() {
  try {
    const healthRes = await fetch('http://127.0.0.1:3000/api/health');
    if (!healthRes.ok) {
      return { reachable: false, reason: `HTTP ${healthRes.status}` };
    }
    const providersRes = await fetch('http://127.0.0.1:3000/api/providers');
    const providersJson = (await providersRes.json()) as {
      providers?: Array<{ id: string; name: string }>;
    };
    const firstProvider = providersJson.providers?.[0]?.id;

    let liveCatalogColdMs: number | null = null;
    let liveCatalogWarmLatencies: number[] = [];
    let liveFilterHeaderMs: number[] = [];
    let liveProviderUsed: string | null = null;
    let liveApprovedCount = 0;
    let livePendingCount = 0;

    if (firstProvider) {
      liveProviderUsed = firstProvider;
      const t0 = performance.now();
      const coldRes = await fetch(
        `http://127.0.0.1:3000/api/catalog?provider=${encodeURIComponent(firstProvider)}&page=1&limit=24`
      );
      liveCatalogColdMs = Number((performance.now() - t0).toFixed(3));
      if (coldRes.ok) {
        const coldJson = (await coldRes.json()) as {
          moderation?: { approvedCount: number; pendingCount: number };
        };
        livePendingCount = coldJson.moderation?.pendingCount ?? 0;

        // Allow up to 2.5s for background worker to scan real provider posters asynchronously
        await new Promise((resolve) => setTimeout(resolve, 2500));

        for (let i = 0; i < 15; i += 1) {
          const s = performance.now();
          const r = await fetch(
            `http://127.0.0.1:3000/api/catalog?provider=${encodeURIComponent(firstProvider)}&page=1&limit=24`
          );
          const body = (await r.json()) as {
            moderation?: { approvedCount: number; pendingCount: number };
          };
          liveCatalogWarmLatencies.push(performance.now() - s);
          const fh = Number(r.headers.get('x-moderation-filter-ms') || '0');
          liveFilterHeaderMs.push(fh);
          liveApprovedCount = body.moderation?.approvedCount ?? liveApprovedCount;
          livePendingCount = body.moderation?.pendingCount ?? livePendingCount;
        }
      }
    }

    const metricsRes = await fetch('http://127.0.0.1:3000/api/moderation/metrics');
    const metricsJson = await metricsRes.json();

    return {
      reachable: true,
      liveProviderUsed,
      liveCatalogColdMs,
      liveApprovedAfterBgWorker: liveApprovedCount,
      livePendingRemaining: livePendingCount,
      liveWarmCatalogApi: summarize(liveCatalogWarmLatencies),
      liveModerationFilterHeader: summarize(liveFilterHeaderMs),
      liveMetricsEndpoint: metricsJson,
    };
  } catch (err) {
    return {
      reachable: false,
      reason: err instanceof Error ? err.message : 'Server unreachable',
    };
  }
}

async function main() {
  const controlled = await runControlledApiBenchmark();
  const live = await runLiveServerCheck();
  console.log(JSON.stringify({ controlled, live }, null, 2));
}

void main();
