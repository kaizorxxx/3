import { performance } from 'perf_hooks';
import type { CatalogItem, EpisodeLink, Info, Post } from '../types.ts';
import { AdminModerationAuth } from './adminAuth.ts';
import { defaultArtworkModerationScanner } from './artworkModerationService.ts';
import { classifyContent } from './contentClassifier.ts';
import {
  buildContentId,
  canonicalizeLink,
  normalizeEpisode,
  normalizeInfo,
  normalizePost,
} from './metadataAnalyzer.ts';
import { ModerationCache, type InvalidationListener } from './moderationCache.ts';
import {
  canAdminApproveContent,
  hasProhibitedFlags,
  isBlockedCategoryOrFilter,
  isBlockedSearchQuery,
  isPubliclyDisplayable,
  parseContentFlags,
  POLICY_VERSION,
} from './moderationPolicy.ts';
import {
  ModerationRepository,
  RollingMetricWindow,
  type AdminListFilter,
  type AuditLogInput,
  type UpsertDecisionInput,
} from './moderationRepository.ts';
import type {
  ArtworkScannerFn,
  AudiencePolicy,
  ContentFlag,
  ContentSafetyMetrics,
  FilterBatchResult,
  ModerationAuditEntry,
  ModerationRecord,
  ModerationStatus,
  NormalizedContent,
} from './types.ts';

export interface ModerationServiceOptions {
  dbPath?: string;
  cacheTtlMs?: number;
  cacheMaxEntries?: number;
  batchSize?: number;
  workerConcurrency?: number;
  artworkTimeoutMs?: number;
  recheckRetryCooldownMs?: number;
  audiencePolicy?: AudiencePolicy;
  artworkScanner?: ArtworkScannerFn;
  autoStartWorker?: boolean;
}

export interface AccessVerdict {
  allowed: boolean;
  status: ModerationStatus;
  contentId: string | null;
  httpStatus: 200 | 202 | 403;
  code: 'OK' | 'CONTENT_BLOCKED' | 'CONTENT_PENDING_MODERATION' | 'CONTENT_NOT_APPROVED';
  reason: string | null;
  filterDurationMs: number;
}

function recordToNormalized(row: ModerationRecord): NormalizedContent {
  let genres: string[] = [];
  let tags: string[] = [];
  let artworkUrls: string[] = [];
  try {
    genres = JSON.parse(row.genres_json || '[]');
  } catch {
    genres = [];
  }
  try {
    tags = JSON.parse(row.tags_json || '[]');
  } catch {
    tags = [];
  }
  try {
    artworkUrls = JSON.parse(row.artwork_urls_json || '[]');
  } catch {
    artworkUrls = [];
  }

  return {
    contentId: row.content_id,
    providerId: row.provider_id,
    canonicalLink: row.canonical_link,
    contentType: row.content_type || 'post',
    title: row.title || '',
    originalTitle: row.original_title || row.title || '',
    synopsis: row.synopsis || '',
    description: '',
    genres: Array.isArray(genres) ? genres : [],
    tags: Array.isArray(tags) ? tags : [],
    ageRating: row.age_rating || 'UNRATED',
    contentWarnings: [],
    artworkUrls: Array.isArray(artworkUrls) ? artworkUrls : [],
    primaryArtworkUrl: Array.isArray(artworkUrls) && artworkUrls[0] ? artworkUrls[0] : '',
    duplicateKey: row.duplicate_key || '',
    metadataHash: row.metadata_hash,
    artworkHash: row.artwork_hash,
    hasMinimalMetadata: Boolean((row.title || '').trim().length >= 2),
  };
}

/**
 * Centralized, fail-closed Content Moderation Engine for Valora Film / Simply.
 * Enforces:
 *   Provider -> Normalization -> Content Moderation -> Approval Check -> Cache -> Public API -> Frontend
 */
export class ModerationService {
  public readonly repository: ModerationRepository;
  public readonly cache: ModerationCache;
  public readonly adminAuth: AdminModerationAuth;
  public readonly audiencePolicy: AudiencePolicy;

  private readonly batchSize: number;
  private readonly workerConcurrency: number;
  private readonly artworkTimeoutMs: number;
  private readonly recheckRetryCooldownMs: number;
  private readonly artworkScanner: ArtworkScannerFn;
  private readonly autoStartWorker: boolean;

  private readonly pendingQueue = new Map<string, NormalizedContent>();
  private workerRunning = false;
  private workerTimer: NodeJS.Timeout | null = null;
  private drainResolvers: Array<() => void> = [];

  // Observability metrics
  private batchesProcessed = 0;
  private totalScanned = 0;
  private artworkScansExecuted = 0;
  private artworkScansSkippedUnchanged = 0;
  private approvedTotal = 0;
  private restrictedTotal = 0;
  private blockedTotal = 0;
  private pendingTotal = 0;
  private recheckTotal = 0;
  private totalWorkerBusyMs = 0;

  private readonly filterLatencyWindow = new RollingMetricWindow(1000);
  private readonly batchDurationWindow = new RollingMetricWindow(500);

  constructor(options: ModerationServiceOptions = {}) {
    this.repository = new ModerationRepository(options.dbPath);
    this.cache = new ModerationCache({
      ttlMs: options.cacheTtlMs ?? 10 * 60 * 1000,
      maxEntries: options.cacheMaxEntries ?? 10_000,
    });
    this.adminAuth = new AdminModerationAuth(this.repository);
    this.audiencePolicy = options.audiencePolicy ?? 'general_safe';
    this.batchSize = Math.max(1, Math.min(options.batchSize ?? 16, 64));
    this.workerConcurrency = Math.max(1, Math.min(options.workerConcurrency ?? 4, 12));
    this.artworkTimeoutMs = options.artworkTimeoutMs ?? 4_000;
    this.recheckRetryCooldownMs = options.recheckRetryCooldownMs ?? 5 * 60 * 1000;
    this.artworkScanner = options.artworkScanner ?? defaultArtworkModerationScanner;
    this.autoStartWorker = options.autoStartWorker ?? true;

    // Mark any records evaluated under an older policy version for re-evaluation
    this.repository.markStalePolicyRecordsForRecheck();

    if (this.autoStartWorker) {
      this.recoverQueueFromDatabase();
    }
  }

  public onCacheInvalidate(listener: InvalidationListener): () => void {
    return this.cache.onInvalidate(listener);
  }

  public clearCache(): void {
    this.cache.clearAll();
  }

  public filterCatalogDefinitions(items: CatalogItem[]): CatalogItem[] {
    return items.filter((item) => !isBlockedCategoryOrFilter(item.title, item.filter));
  }

  public isCategoryFilterBlocked(filter?: string): boolean {
    return isBlockedCategoryOrFilter('', filter);
  }

  public isSearchQueryBlocked(query: string): boolean {
    return isBlockedSearchQuery(query);
  }

  private recoverQueueFromDatabase(): void {
    try {
      const rows = this.repository.getPendingOrRecheckRows(this.batchSize * 4);
      for (const row of rows) {
        const normalized = recordToNormalized(row);
        if (normalized.hasMinimalMetadata) {
          this.pendingQueue.set(row.content_id, normalized);
        }
      }
      if (this.pendingQueue.size > 0) {
        this.scheduleWorker();
      }
    } catch {
      // Non-fatal on startup
    }
  }

  private cacheRecord(row: ModerationRecord): void {
    this.cache.set({
      contentId: row.content_id,
      status: row.moderation_status,
      flags: parseContentFlags(row.content_flags),
      metadataHash: row.metadata_hash,
      artworkHash: row.artwork_hash,
      policyVersion: row.policy_version,
      reason: row.moderation_reason,
      updatedAt: row.updated_at,
    });
  }

  /**
   * Fast O(1) approval verification used by media relay / proxy-stream endpoints
   * to revoke playback immediately if a previously approved item becomes blocked.
   */
  public isContentApprovedById(contentId: string): boolean {
    if (!contentId) return false;
    const cached = this.cache.peek(contentId);
    if (cached) {
      if (cached.policyVersion !== POLICY_VERSION) return false;
      return isPubliclyDisplayable(cached.status, cached.flags, this.audiencePolicy);
    }

    const row = this.repository.getById(contentId);
    if (!row) return false;
    this.cacheRecord(row);
    if (row.policy_version !== POLICY_VERSION) return false;
    return isPubliclyDisplayable(
      row.moderation_status,
      parseContentFlags(row.content_flags),
      this.audiencePolicy
    );
  }

  /**
   * Checks whether a contentId is explicitly blocked/restricted in the current instance DB/cache.
   * Used on stateless serverless runtimes (e.g. Vercel) alongside cryptographically signed
   * media tokens that were only minted after full moderation approval.
   */
  public isContentExplicitlyBlockedById(contentId: string): boolean {
    if (!contentId) return true;
    const cached = this.cache.peek(contentId);
    if (cached) {
      return !isPubliclyDisplayable(cached.status, cached.flags, this.audiencePolicy);
    }
    const row = this.repository.getById(contentId);
    if (!row) return false;
    this.cacheRecord(row);
    return !isPubliclyDisplayable(
      row.moderation_status,
      parseContentFlags(row.content_flags),
      this.audiencePolicy
    );
  }

  /**
   * Non-blocking, fail-closed moderation filter for catalog, homepage, search,
   * recommendations, trending, popular, and latest post lists.
   */
  public filterPosts(
    providerId: string,
    posts: Post[],
    providerCategoryFilter?: string
  ): FilterBatchResult<Post> {
    const start = performance.now();
    if (posts.length === 0) {
      return {
        approved: [],
        totalInput: 0,
        approvedCount: 0,
        pendingCount: 0,
        restrictedCount: 0,
        blockedCount: 0,
        needsRecheckCount: 0,
        enqueuedCount: 0,
        filterDurationMs: 0,
        dbQueryDurationMs: 0,
        cacheHits: 0,
        cacheMisses: 0,
      };
    }

    const normalizedEntries = posts.map((post) => ({
      post,
      content: normalizePost(providerId, post, providerCategoryFilter),
    }));

    let localCacheHits = 0;
    let localCacheMisses = 0;
    const cacheMissIds: string[] = [];
    const resolvedMap = new Map<
      string,
      {
        status: ModerationStatus;
        flags: ContentFlag[];
        metadataHash: string;
        artworkHash: string;
        policyVersion: string;
        updatedAt: number;
        contentType?: string;
        title?: string;
      }
    >();

    // Step 1: O(1) L1 cache lookup
    for (const { content } of normalizedEntries) {
      const cached = this.cache.get(content.contentId);
      if (cached) {
        localCacheHits += 1;
        resolvedMap.set(content.contentId, {
          status: cached.status,
          flags: cached.flags,
          metadataHash: cached.metadataHash,
          artworkHash: cached.artworkHash,
          policyVersion: cached.policyVersion,
          updatedAt: cached.updatedAt,
        });
      } else {
        localCacheMisses += 1;
        cacheMissIds.push(content.contentId);
      }
    }

    // Step 2: Single batched indexed SQLite query for cache misses
    let dbDurationMs = 0;
    if (cacheMissIds.length > 0) {
      const uniqueMissIds = Array.from(new Set(cacheMissIds));
      const dbRes = this.repository.batchFetchByIds(uniqueMissIds);
      dbDurationMs += dbRes.durationMs;
      for (const [id, row] of dbRes.records.entries()) {
        this.cacheRecord(row);
        resolvedMap.set(id, {
          status: row.moderation_status,
          flags: parseContentFlags(row.content_flags),
          metadataHash: row.metadata_hash,
          artworkHash: row.artwork_hash,
          policyVersion: row.policy_version,
          updatedAt: row.updated_at,
          contentType: row.content_type,
          title: row.title,
        });
      }
    }

    // Step 3: Strict fail-closed evaluation + queue batching
    const approved: Post[] = [];
    const upserts: UpsertDecisionInput[] = [];
    const audits: AuditLogInput[] = [];
    const enqueueList: NormalizedContent[] = [];

    let pendingCount = 0;
    let restrictedCount = 0;
    let blockedCount = 0;
    let needsRecheckCount = 0;
    const now = Date.now();

    for (const { post, content } of normalizedEntries) {
      const existing = resolvedMap.get(content.contentId);

      // Brand-new content -> classify metadata fast, never auto-approve without artwork worker
      if (!existing) {
        const cls = classifyContent(content);
        const dupBlocked =
          content.duplicateKey ? this.repository.findBlockedDuplicate(content.duplicateKey) : null;

        if (dupBlocked) {
          const dupFlags = parseContentFlags(dupBlocked.content_flags);
          const mergedFlags = Array.from(new Set<ContentFlag>([...cls.flags, ...dupFlags]));
          blockedCount += 1;
          upserts.push({
            content,
            status: 'blocked',
            ageRating: '18+',
            flags: mergedFlags,
            score: Math.max(0.92, cls.score),
            confidence: 0.95,
            reason: `DUPLICATE_BLOCKED_FROM_${dupBlocked.provider_id.toUpperCase()}`,
            reviewedAt: now,
            reviewedBy: 'system:duplicate_guard',
            policyVersion: POLICY_VERSION,
          });
          audits.push({
            contentId: content.contentId,
            providerId: content.providerId,
            previousStatus: null,
            newStatus: 'blocked',
            action: 'duplicate_block_propagation',
            actor: 'system:duplicate_guard',
            reason: `Matched blocked duplicate ${dupBlocked.content_id}`,
            flags: mergedFlags,
            score: Math.max(0.92, cls.score),
            policyVersion: POLICY_VERSION,
          });
          this.cache.set({
            contentId: content.contentId,
            status: 'blocked',
            flags: mergedFlags,
            metadataHash: content.metadataHash,
            artworkHash: content.artworkHash,
            policyVersion: POLICY_VERSION,
            reason: `DUPLICATE_BLOCKED_FROM_${dupBlocked.provider_id.toUpperCase()}`,
            updatedAt: now,
          });
          continue;
        }

        if (cls.recommendedStatus === 'blocked') {
          blockedCount += 1;
          upserts.push({
            content,
            status: 'blocked',
            ageRating: cls.ageRating,
            flags: cls.flags,
            score: cls.score,
            confidence: cls.confidence,
            reason: cls.reason,
            reviewedAt: now,
            reviewedBy: 'system:classifier',
            policyVersion: POLICY_VERSION,
          });
          audits.push({
            contentId: content.contentId,
            providerId: content.providerId,
            previousStatus: null,
            newStatus: 'blocked',
            action: 'auto_classify',
            actor: 'system:classifier',
            reason: cls.reason,
            flags: cls.flags,
            score: cls.score,
            policyVersion: POLICY_VERSION,
          });
          this.cache.set({
            contentId: content.contentId,
            status: 'blocked',
            flags: cls.flags,
            metadataHash: content.metadataHash,
            artworkHash: content.artworkHash,
            policyVersion: POLICY_VERSION,
            reason: cls.reason,
            updatedAt: now,
          });
          continue;
        }

        if (cls.recommendedStatus === 'restricted') {
          restrictedCount += 1;
          upserts.push({
            content,
            status: 'restricted',
            ageRating: cls.ageRating,
            flags: cls.flags,
            score: cls.score,
            confidence: cls.confidence,
            reason: cls.reason,
            reviewedAt: now,
            reviewedBy: 'system:classifier',
            policyVersion: POLICY_VERSION,
          });
          audits.push({
            contentId: content.contentId,
            providerId: content.providerId,
            previousStatus: null,
            newStatus: 'restricted',
            action: 'auto_classify',
            actor: 'system:classifier',
            reason: cls.reason,
            flags: cls.flags,
            score: cls.score,
            policyVersion: POLICY_VERSION,
          });
          this.cache.set({
            contentId: content.contentId,
            status: 'restricted',
            flags: cls.flags,
            metadataHash: content.metadataHash,
            artworkHash: content.artworkHash,
            policyVersion: POLICY_VERSION,
            reason: cls.reason,
            updatedAt: now,
          });
          if (isPubliclyDisplayable('restricted', cls.flags, this.audiencePolicy)) {
            approved.push(post);
          }
          continue;
        }

        // Default status for new content: pending_review (hidden until async worker completes!)
        pendingCount += 1;
        upserts.push({
          content,
          status: 'pending_review',
          ageRating: cls.ageRating,
          flags: cls.flags,
          score: cls.score,
          confidence: cls.confidence,
          reason: cls.hasOwnProperty('reason') ? cls.reason : 'PENDING_BACKGROUND_MODERATION',
          reviewedAt: null,
          reviewedBy: null,
          policyVersion: POLICY_VERSION,
        });
        audits.push({
          contentId: content.contentId,
          providerId: content.providerId,
          previousStatus: null,
          newStatus: 'pending_review',
          action: 'ingest_pending_review',
          actor: 'system:ingest',
          reason: content.hasMinimalMetadata
            ? 'Queued for asynchronous artwork & policy evaluation'
            : 'MISSING_METADATA_REQUIRES_REVIEW',
          flags: cls.flags,
          score: cls.score,
          policyVersion: POLICY_VERSION,
        });
        this.cache.set({
          contentId: content.contentId,
          status: 'pending_review',
          flags: cls.flags,
          metadataHash: content.metadataHash,
          artworkHash: content.artworkHash,
          policyVersion: POLICY_VERSION,
          reason: cls.reason,
          updatedAt: now,
        });

        // Only enqueue items with minimal metadata for automated worker; missing-metadata stays pending_review!
        if (content.hasMinimalMetadata && cls.recommendedStatus === 'approved') {
          enqueueList.push(content);
        }
        continue;
      }

      // Existing record check: policy version mismatch OR metadata/artwork changed
      const isPolicyStale = existing.policyVersion !== POLICY_VERSION;
      const isEnrichedMetaRecord =
        existing.contentType === 'movie' || existing.contentType === 'series';
      const titleChanged =
        isEnrichedMetaRecord && existing.title
          ? existing.title.trim() !== content.title.trim()
          : existing.metadataHash !== content.metadataHash;
      const artworkChanged =
        !isEnrichedMetaRecord && existing.artworkHash !== content.artworkHash;

      if (existing.status === 'blocked') {
        this.artworkScansSkippedUnchanged += 1;
        blockedCount += 1;
        continue;
      }

      if (isPolicyStale || titleChanged || artworkChanged) {
        needsRecheckCount += 1;
        const cls = classifyContent(content);
        const nextStatus: ModerationStatus =
          cls.recommendedStatus === 'blocked' ? 'blocked' : 'needs_recheck';

        upserts.push({
          content,
          status: nextStatus,
          ageRating: cls.ageRating,
          flags: cls.flags,
          score: cls.score,
          confidence: cls.confidence,
          reason:
            nextStatus === 'blocked'
              ? cls.reason
              : isPolicyStale
                ? 'POLICY_VERSION_CHANGED_RECHECK'
                : 'METADATA_OR_ARTWORK_CHANGED_RECHECK',
          reviewedAt: nextStatus === 'blocked' ? now : null,
          reviewedBy: nextStatus === 'blocked' ? 'system:classifier' : null,
          policyVersion: POLICY_VERSION,
        });
        audits.push({
          contentId: content.contentId,
          providerId: content.providerId,
          previousStatus: existing.status,
          newStatus: nextStatus,
          action: 'change_detected_recheck',
          actor: 'system:change_detector',
          reason: isPolicyStale ? 'Policy version changed' : 'Metadata or artwork hash changed',
          flags: cls.flags,
          score: cls.score,
          policyVersion: POLICY_VERSION,
        });
        this.cache.set({
          contentId: content.contentId,
          status: nextStatus,
          flags: cls.flags,
          metadataHash: content.metadataHash,
          artworkHash: content.artworkHash,
          policyVersion: POLICY_VERSION,
          reason: nextStatus === 'blocked' ? cls.reason : 'METADATA_OR_ARTWORK_CHANGED_RECHECK',
          updatedAt: now,
        });

        if (nextStatus === 'needs_recheck' && content.hasMinimalMetadata) {
          enqueueList.push(content);
        }
        continue;
      }

      // Matching version & hashes -> apply strict policy decision
      if (isPubliclyDisplayable(existing.status, existing.flags, this.audiencePolicy)) {
        this.artworkScansSkippedUnchanged += 1;
        approved.push(post);
      } else if (existing.status === 'restricted') {
        this.artworkScansSkippedUnchanged += 1;
        restrictedCount += 1;
      } else if (existing.status === 'needs_recheck') {
        needsRecheckCount += 1;
        if (
          now - existing.updatedAt >= this.recheckRetryCooldownMs &&
          !this.pendingQueue.has(content.contentId) &&
          content.hasMinimalMetadata
        ) {
          enqueueList.push(content);
        } else {
          this.artworkScansSkippedUnchanged += 1;
        }
      } else {
        // pending_review -> keep hidden; enqueue only if clean metadata & not queued yet
        pendingCount += 1;
        if (
          content.hasMinimalMetadata &&
          !this.pendingQueue.has(content.contentId) &&
          !existing.flags.includes('unknown_content')
        ) {
          const cls = classifyContent(content);
          if (cls.recommendedStatus === 'approved') {
            enqueueList.push(content);
          }
        }
      }
    }

    if (upserts.length > 0) {
      dbDurationMs += this.repository.batchUpsertRecords(upserts, audits);
    }

    if (enqueueList.length > 0) {
      for (const item of enqueueList) {
        this.pendingQueue.set(item.contentId, item);
      }
      if (this.autoStartWorker) {
        this.scheduleWorker();
      }
    } else if (this.pendingQueue.size > 0 && this.autoStartWorker) {
      this.scheduleWorker();
    }

    const filterDurationMs = performance.now() - start;
    this.filterLatencyWindow.record(filterDurationMs);

    return {
      approved,
      totalInput: posts.length,
      approvedCount: approved.length,
      pendingCount,
      restrictedCount,
      blockedCount,
      needsRecheckCount,
      enqueuedCount: enqueueList.length,
      filterDurationMs,
      dbQueryDurationMs: dbDurationMs,
      cacheHits: localCacheHits,
      cacheMisses: localCacheMisses,
    };
  }

  /**
   * Non-blocking, fail-closed moderation enforcement for Movie & Series Detail (/api/meta).
   * Also registers child episode/play links in `content_links_map` so /api/episodes and
   * /api/streams inherit strict parent approval checks.
   */
  public checkMeta(providerId: string, link: string, info: Info): AccessVerdict {
    const start = performance.now();
    const content = normalizeInfo(providerId, link, info);
    const now = Date.now();

    // Register all child episode & direct stream links under this canonical parent contentId
    const childLinks: Array<{ childLink: string; linkKind: 'episodes_list' | 'play_link' }> = [];
    if (Array.isArray(info.linkList)) {
      for (const group of info.linkList) {
        if (group.episodesLink) {
          childLinks.push({
            childLink: canonicalizeLink(group.episodesLink),
            linkKind: 'episodes_list',
          });
        }
        if (Array.isArray(group.directLinks)) {
          for (const dl of group.directLinks) {
            if (dl.link) {
              childLinks.push({
                childLink: canonicalizeLink(dl.link),
                linkKind: 'play_link',
              });
            }
          }
        }
      }
    }
    if (childLinks.length > 0) {
      this.repository.registerChildLinks(providerId, content.contentId, childLinks);
    }

    const existing = this.repository.getById(content.contentId);
    const cls = classifyContent(content);
    const dupBlocked =
      content.duplicateKey ? this.repository.findBlockedDuplicate(content.duplicateKey) : null;

    // 1. Existing explicit block OR duplicate block OR classifier immediate block
    if (
      existing?.moderation_status === 'blocked' ||
      dupBlocked ||
      cls.recommendedStatus === 'blocked'
    ) {
      const existingFlags = existing ? parseContentFlags(existing.content_flags) : [];
      const dupFlags = dupBlocked ? parseContentFlags(dupBlocked.content_flags) : [];
      const mergedFlags = Array.from(
        new Set<ContentFlag>([...existingFlags, ...dupFlags, ...cls.flags])
      );
      const reason =
        existing?.moderation_status === 'blocked'
          ? existing.moderation_reason || 'BLOCKED_CONTENT'
          : dupBlocked
            ? `DUPLICATE_BLOCKED_FROM_${dupBlocked.provider_id.toUpperCase()}`
            : cls.reason;

      if (!existing || existing.moderation_status !== 'blocked') {
        this.repository.batchUpsertRecords(
          [
            {
              content,
              status: 'blocked',
              ageRating: cls.ageRating === 'UNRATED' ? '18+' : cls.ageRating,
              flags: mergedFlags,
              score: Math.max(0.9, cls.score),
              confidence: Math.max(0.9, cls.confidence),
              reason,
              reviewedAt: now,
              reviewedBy: dupBlocked ? 'system:duplicate_guard' : 'system:classifier',
              policyVersion: POLICY_VERSION,
            },
          ],
          [
            {
              contentId: content.contentId,
              providerId: content.providerId,
              previousStatus: existing?.moderation_status ?? null,
              newStatus: 'blocked',
              action: 'meta_auto_block',
              actor: 'system:classifier',
              reason,
              flags: mergedFlags,
              score: Math.max(0.9, cls.score),
              policyVersion: POLICY_VERSION,
            },
          ]
        );
        this.cache.invalidate(content.contentId);
      }

      this.cache.set({
        contentId: content.contentId,
        status: 'blocked',
        flags: mergedFlags,
        metadataHash: content.metadataHash,
        artworkHash: content.artworkHash,
        policyVersion: POLICY_VERSION,
        reason,
        updatedAt: now,
      });

      const durationMs = performance.now() - start;
      this.filterLatencyWindow.record(durationMs);
      return {
        allowed: false,
        status: 'blocked',
        contentId: content.contentId,
        httpStatus: 403,
        code: 'CONTENT_BLOCKED',
        reason,
        filterDurationMs: durationMs,
      };
    }

    // 2. Classifier flags restricted -> update & apply audience policy
    if (cls.recommendedStatus === 'restricted') {
      this.repository.batchUpsertRecords(
        [
          {
            content,
            status: 'restricted',
            ageRating: cls.ageRating,
            flags: cls.flags,
            score: cls.score,
            confidence: cls.confidence,
            reason: cls.reason,
            reviewedAt: now,
            reviewedBy: 'system:classifier',
            policyVersion: POLICY_VERSION,
          },
        ],
        [
          {
            contentId: content.contentId,
            providerId: content.providerId,
            previousStatus: existing?.moderation_status ?? null,
            newStatus: 'restricted',
            action: 'meta_classify_restricted',
            actor: 'system:classifier',
            reason: cls.reason,
            flags: cls.flags,
            score: cls.score,
            policyVersion: POLICY_VERSION,
          },
        ]
      );
      this.cache.set({
        contentId: content.contentId,
        status: 'restricted',
        flags: cls.flags,
        metadataHash: content.metadataHash,
        artworkHash: content.artworkHash,
        policyVersion: POLICY_VERSION,
        reason: cls.reason,
        updatedAt: now,
      });

      const allowed = isPubliclyDisplayable('restricted', cls.flags, this.audiencePolicy);
      const durationMs = performance.now() - start;
      this.filterLatencyWindow.record(durationMs);
      return {
        allowed,
        status: 'restricted',
        contentId: content.contentId,
        httpStatus: allowed ? 200 : 403,
        code: allowed ? 'OK' : 'CONTENT_BLOCKED',
        reason: cls.reason,
        filterDurationMs: durationMs,
      };
    }

    // 3. Already approved with valid policy & matching metadata/artwork (or clean detail enrichment over approved catalog card)
    if (
      existing &&
      existing.moderation_status === 'approved' &&
      existing.policy_version === POLICY_VERSION &&
      !hasProhibitedFlags(parseContentFlags(existing.content_flags))
    ) {
      const existingArtworks: string[] = (() => {
        try {
          return JSON.parse(existing.artwork_urls_json || '[]');
        } catch {
          return [];
        }
      })();
      const hasNewArtwork = content.artworkUrls.some((url) => !existingArtworks.includes(url));

      if (!hasNewArtwork && cls.recommendedStatus === 'approved') {
        // Persist enriched synopsis/tags/type without downgrading already-verified artwork
        if (existing.content_type === 'post' || existing.metadata_hash !== content.metadataHash) {
          this.repository.batchUpsertRecords([
            {
              content,
              status: 'approved',
              ageRating: cls.ageRating,
              flags: [],
              score: cls.score,
              confidence: cls.confidence,
              reason: existing.moderation_reason || 'CLEAN_METADATA_VERIFIED',
              reviewedAt: existing.reviewed_at ?? now,
              reviewedBy: existing.reviewed_by ?? 'system:worker',
              policyVersion: POLICY_VERSION,
            },
          ]);
        }
        this.cache.set({
          contentId: content.contentId,
          status: 'approved',
          flags: [],
          metadataHash: content.metadataHash,
          artworkHash: content.artworkHash,
          policyVersion: POLICY_VERSION,
          reason: existing.moderation_reason,
          updatedAt: now,
        });
        this.artworkScansSkippedUnchanged += 1;
        const durationMs = performance.now() - start;
        this.filterLatencyWindow.record(durationMs);
        return {
          allowed: true,
          status: 'approved',
          contentId: content.contentId,
          httpStatus: 200,
          code: 'OK',
          reason: null,
          filterDurationMs: durationMs,
        };
      }
    }

    // 4. New, pending_review, missing metadata, or new artwork -> fail-closed & enqueue worker if clean
    const targetStatus: ModerationStatus =
      existing && existing.moderation_status === 'approved' ? 'needs_recheck' : 'pending_review';

    this.repository.batchUpsertRecords(
      [
        {
          content,
          status: targetStatus,
          ageRating: cls.ageRating,
          flags: cls.flags,
          score: cls.score,
          confidence: cls.confidence,
          reason: cls.reason,
          reviewedAt: null,
          reviewedBy: null,
          policyVersion: POLICY_VERSION,
        },
      ],
      [
        {
          contentId: content.contentId,
          providerId: content.providerId,
          previousStatus: existing?.moderation_status ?? null,
          newStatus: targetStatus,
          action: 'meta_queued_review',
          actor: 'system:ingest',
          reason: cls.reason,
          flags: cls.flags,
          score: cls.score,
          policyVersion: POLICY_VERSION,
        },
      ]
    );

    this.cache.set({
      contentId: content.contentId,
      status: targetStatus,
      flags: cls.flags,
      metadataHash: content.metadataHash,
      artworkHash: content.artworkHash,
      policyVersion: POLICY_VERSION,
      reason: cls.reason,
      updatedAt: now,
    });

    if (content.hasMinimalMetadata && cls.recommendedStatus === 'approved') {
      this.pendingQueue.set(content.contentId, content);
      if (this.autoStartWorker) {
        this.scheduleWorker();
      }
    }

    const durationMs = performance.now() - start;
    this.filterLatencyWindow.record(durationMs);
    return {
      allowed: false,
      status: targetStatus,
      contentId: content.contentId,
      httpStatus: 202,
      code: 'CONTENT_PENDING_MODERATION',
      reason: cls.reason,
      filterDurationMs: durationMs,
    };
  }

  /**
   * Strict server-side authorization gate for /api/episodes.
   * Rejects blocked, pending, restricted (under default policy), or unknown/unregistered content.
   */
  public verifyEpisodeEndpointAccess(
    providerId: string,
    episodesUrl: string,
    parentContentLink?: string
  ): AccessVerdict {
    const start = performance.now();
    const canonicalEpisodesUrl = canonicalizeLink(episodesUrl);

    if (isBlockedCategoryOrFilter('', canonicalEpisodesUrl)) {
      const durationMs = performance.now() - start;
      return {
        allowed: false,
        status: 'blocked',
        contentId: null,
        httpStatus: 403,
        code: 'CONTENT_BLOCKED',
        reason: 'BLOCKED_EPISODE_URL_POLICY',
        filterDurationMs: durationMs,
      };
    }

    const parentContentId =
      (parentContentLink ? buildContentId(providerId, parentContentLink) : null) ||
      this.repository.findParentContentIdByChildLink(providerId, canonicalEpisodesUrl) ||
      buildContentId(providerId, canonicalEpisodesUrl);

    const record = this.repository.getById(parentContentId);
    const durationMs = performance.now() - start;

    if (!record) {
      return {
        allowed: false,
        status: 'pending_review',
        contentId: parentContentId,
        httpStatus: 403,
        code: 'CONTENT_NOT_APPROVED',
        reason: 'UNVERIFIED_PARENT_CONTENT_DENIED',
        filterDurationMs: durationMs,
      };
    }

    const flags = parseContentFlags(record.content_flags);
    if (record.moderation_status === 'blocked' || hasProhibitedFlags(flags)) {
      return {
        allowed: false,
        status: 'blocked',
        contentId: record.content_id,
        httpStatus: 403,
        code: 'CONTENT_BLOCKED',
        reason: record.moderation_reason || 'PARENT_CONTENT_BLOCKED',
        filterDurationMs: durationMs,
      };
    }

    if (
      record.policy_version !== POLICY_VERSION ||
      !isPubliclyDisplayable(record.moderation_status, flags, this.audiencePolicy)
    ) {
      return {
        allowed: false,
        status: record.moderation_status,
        contentId: record.content_id,
        httpStatus: 202,
        code: 'CONTENT_PENDING_MODERATION',
        reason: record.moderation_reason || 'PARENT_CONTENT_NOT_APPROVED',
        filterDurationMs: durationMs,
      };
    }

    return {
      allowed: true,
      status: record.moderation_status,
      contentId: record.content_id,
      httpStatus: 200,
      code: 'OK',
      reason: null,
      filterDurationMs: durationMs,
    };
  }

  /**
   * Moderates individual episodes returned by a provider and binds their links to parent content_id.
   */
  public filterEpisodes(
    providerId: string,
    parentContentId: string,
    episodes: EpisodeLink[]
  ): EpisodeLink[] {
    if (episodes.length === 0) return [];

    const childLinks: Array<{ childLink: string; linkKind: 'episode' }> = [];
    const safeEpisodes: EpisodeLink[] = [];

    for (const ep of episodes) {
      const normalized = normalizeEpisode(providerId, ep);
      const cls = classifyContent(normalized);
      if (cls.recommendedStatus === 'blocked' || cls.prohibited) {
        // Persist explicit block on the episode link so direct /api/streams calls fail-closed
        this.repository.batchUpsertRecords(
          [
            {
              content: normalized,
              status: 'blocked',
              ageRating: cls.ageRating,
              flags: cls.flags,
              score: cls.score,
              confidence: cls.confidence,
              reason: cls.reason,
              reviewedAt: Date.now(),
              reviewedBy: 'system:episode_classifier',
              policyVersion: POLICY_VERSION,
            },
          ],
          [
            {
              contentId: normalized.contentId,
              providerId: normalized.providerId,
              previousStatus: null,
              newStatus: 'blocked',
              action: 'episode_auto_block',
              actor: 'system:episode_classifier',
              reason: cls.reason,
              flags: cls.flags,
              score: cls.score,
              policyVersion: POLICY_VERSION,
            },
          ]
        );
        this.cache.invalidate(normalized.contentId);
        continue;
      }

      // Check if this specific episode link was manually blocked in DB
      const existingEp = this.repository.getById(normalized.contentId);
      if (existingEp && existingEp.moderation_status === 'blocked') {
        continue;
      }

      childLinks.push({
        childLink: normalized.canonicalLink,
        linkKind: 'episode',
      });
      safeEpisodes.push(ep);
    }

    if (childLinks.length > 0) {
      this.repository.registerChildLinks(providerId, parentContentId, childLinks);
    }

    return safeEpisodes;
  }

  /**
   * Strict fail-closed enforcement for /api/streams.
   * Verifies that BOTH the play/episode link (if individually moderated) AND its parent
   * movie/series content are explicitly approved before returning stream URLs.
   */
  public verifyStreamEndpointAccess(
    providerId: string,
    playLink: string,
    parentContentLink?: string
  ): AccessVerdict {
    const start = performance.now();
    const canonicalPlay = canonicalizeLink(playLink);

    if (isBlockedCategoryOrFilter('', canonicalPlay)) {
      return {
        allowed: false,
        status: 'blocked',
        contentId: null,
        httpStatus: 403,
        code: 'CONTENT_BLOCKED',
        reason: 'BLOCKED_STREAM_LINK_POLICY',
        filterDurationMs: performance.now() - start,
      };
    }

    // Check if the playLink itself has an explicit moderation record (e.g. blocked episode)
    const directPlayId = buildContentId(providerId, canonicalPlay);
    const directRecord = this.repository.getById(directPlayId);
    if (directRecord) {
      const directFlags = parseContentFlags(directRecord.content_flags);
      if (directRecord.moderation_status === 'blocked' || hasProhibitedFlags(directFlags)) {
        return {
          allowed: false,
          status: 'blocked',
          contentId: directRecord.content_id,
          httpStatus: 403,
          code: 'CONTENT_BLOCKED',
          reason: directRecord.moderation_reason || 'STREAM_ITEM_BLOCKED',
          filterDurationMs: performance.now() - start,
        };
      }
    }

    // Resolve parent movie/series content_id
    const mappedParentId = this.repository.findParentContentIdByChildLink(
      providerId,
      canonicalPlay
    );
    const explicitParentId = parentContentLink
      ? buildContentId(providerId, parentContentLink)
      : null;

    const candidateIds = Array.from(
      new Set([explicitParentId, mappedParentId, directPlayId].filter((x): x is string => Boolean(x)))
    );

    let approvedContentId: string | null = null;
    let blockingVerdict: AccessVerdict | null = null;

    for (const cid of candidateIds) {
      const row = this.repository.getById(cid);
      if (!row) continue;

      const flags = parseContentFlags(row.content_flags);
      if (row.moderation_status === 'blocked' || hasProhibitedFlags(flags)) {
        return {
          allowed: false,
          status: 'blocked',
          contentId: row.content_id,
          httpStatus: 403,
          code: 'CONTENT_BLOCKED',
          reason: row.moderation_reason || 'CONTENT_BLOCKED',
          filterDurationMs: performance.now() - start,
        };
      }

      if (
        row.policy_version === POLICY_VERSION &&
        isPubliclyDisplayable(row.moderation_status, flags, this.audiencePolicy)
      ) {
        approvedContentId = row.content_id;
      } else if (!blockingVerdict) {
        blockingVerdict = {
          allowed: false,
          status: row.moderation_status,
          contentId: row.content_id,
          httpStatus: row.moderation_status === 'restricted' ? 403 : 202,
          code:
            row.moderation_status === 'restricted'
              ? 'CONTENT_BLOCKED'
              : 'CONTENT_PENDING_MODERATION',
          reason: row.moderation_reason || 'CONTENT_NOT_APPROVED',
          filterDurationMs: performance.now() - start,
        };
      }
    }

    // If an explicit parent was provided and it is NOT approved, never fall back to an unrelated record
    if (explicitParentId) {
      const parentRow = this.repository.getById(explicitParentId);
      if (
        !parentRow ||
        parentRow.policy_version !== POLICY_VERSION ||
        !isPubliclyDisplayable(
          parentRow.moderation_status,
          parseContentFlags(parentRow.content_flags),
          this.audiencePolicy
        )
      ) {
        const status = parentRow?.moderation_status ?? 'pending_review';
        return {
          allowed: false,
          status,
          contentId: explicitParentId,
          httpStatus: status === 'blocked' || !parentRow ? 403 : 202,
          code:
            status === 'blocked'
              ? 'CONTENT_BLOCKED'
              : !parentRow
                ? 'CONTENT_NOT_APPROVED'
                : 'CONTENT_PENDING_MODERATION',
          reason: parentRow?.moderation_reason || 'PARENT_CONTENT_NOT_APPROVED',
          filterDurationMs: performance.now() - start,
        };
      }
      approvedContentId = parentRow.content_id;
    }

    if (approvedContentId) {
      return {
        allowed: true,
        status: 'approved',
        contentId: approvedContentId,
        httpStatus: 200,
        code: 'OK',
        reason: null,
        filterDurationMs: performance.now() - start,
      };
    }

    if (blockingVerdict) {
      return blockingVerdict;
    }

    // Default-deny: unknown / unreviewed stream link with no approved parent record
    return {
      allowed: false,
      status: 'pending_review',
      contentId: directPlayId,
      httpStatus: 403,
      code: 'CONTENT_NOT_APPROVED',
      reason: 'UNVERIFIED_STREAM_CONTENT_DENIED',
      filterDurationMs: performance.now() - start,
    };
  }

  /**
   * Batch revalidation for client-stored Watch History, Watchlist/Favorites, and Downloads.
   * Ensures blocked or unapproved items cannot remain exposed in personal lists.
   */
  public validateSavedItemsBatch(
    items: Array<{ provider: string; link: string }>
  ): Record<string, { allowed: boolean; status: ModerationStatus }> {
    const output: Record<string, { allowed: boolean; status: ModerationStatus }> = {};
    if (items.length === 0) return output;

    const pairs = items.map((item) => ({
      key: `${item.provider}::${item.link}`,
      contentId: buildContentId(item.provider, item.link),
    }));

    const uniqueIds = Array.from(new Set(pairs.map((p) => p.contentId)));
    const dbRes = this.repository.batchFetchByIds(uniqueIds);

    for (const pair of pairs) {
      const row = dbRes.records.get(pair.contentId);
      if (!row) {
        output[pair.key] = { allowed: false, status: 'pending_review' };
        continue;
      }
      const flags = parseContentFlags(row.content_flags);
      const allowed =
        row.policy_version === POLICY_VERSION &&
        isPubliclyDisplayable(row.moderation_status, flags, this.audiencePolicy);
      output[pair.key] = {
        allowed,
        status: row.moderation_status,
      };
    }

    return output;
  }

  // ===========================================================================
  // Asynchronous Background Batch Worker
  // ===========================================================================

  private scheduleWorker(): void {
    if (this.workerRunning || this.workerTimer !== null) return;
    this.workerTimer = setTimeout(() => {
      this.workerTimer = null;
      void this.runWorkerLoop();
    }, 5);
    if (typeof this.workerTimer.unref === 'function') {
      this.workerTimer.unref();
    }
  }

  public async waitForQueueDrain(): Promise<void> {
    if (this.pendingQueue.size === 0 && !this.workerRunning) {
      return;
    }
    if (!this.workerRunning) {
      this.scheduleWorker();
    }
    await new Promise<void>((resolve) => {
      this.drainResolvers.push(resolve);
    });
  }

  private notifyDrainWaiters(): void {
    if (this.pendingQueue.size === 0 && !this.workerRunning && this.drainResolvers.length > 0) {
      const waiters = this.drainResolvers.splice(0, this.drainResolvers.length);
      for (const resolve of waiters) resolve();
    }
  }

  private async runWorkerLoop(): Promise<void> {
    if (this.workerRunning) return;
    this.workerRunning = true;

    try {
      while (this.pendingQueue.size > 0) {
        const batch: NormalizedContent[] = [];
        for (const [id, content] of this.pendingQueue.entries()) {
          batch.push(content);
          this.pendingQueue.delete(id);
          if (batch.length >= this.batchSize) break;
        }
        if (batch.length === 0) break;

        await this.processBatch(batch);
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    } finally {
      this.workerRunning = false;
      if (this.pendingQueue.size > 0) {
        this.scheduleWorker();
      } else {
        this.notifyDrainWaiters();
      }
    }
  }

  private async evaluateCandidateInBackground(content: NormalizedContent): Promise<{
    content: NormalizedContent;
    previousStatus: ModerationStatus | null;
    status: ModerationStatus;
    ageRating: string;
    flags: ContentFlag[];
    score: number;
    confidence: number;
    reason: string | null;
  }> {
    const existing = this.repository.getById(content.contentId);
    const previousStatus = existing?.moderation_status ?? null;

    // Never overwrite an admin manual block during automated background scanning
    if (existing?.moderation_status === 'blocked' && existing.reviewed_by?.startsWith('admin:')) {
      return {
        content,
        previousStatus,
        status: 'blocked',
        ageRating: existing.age_rating,
        flags: parseContentFlags(existing.content_flags),
        score: existing.moderation_score,
        confidence: existing.confidence,
        reason: existing.moderation_reason,
      };
    }

    const cls = classifyContent(content);
    if (cls.recommendedStatus === 'blocked') {
      return {
        content,
        previousStatus,
        status: 'blocked',
        ageRating: cls.ageRating,
        flags: cls.flags,
        score: cls.score,
        confidence: cls.confidence,
        reason: cls.reason,
      };
    }

    if (cls.recommendedStatus === 'pending_review') {
      return {
        content,
        previousStatus,
        status: 'pending_review',
        ageRating: cls.ageRating,
        flags: cls.flags,
        score: cls.score,
        confidence: cls.confidence,
        reason: cls.reason,
      };
    }

    if (cls.recommendedStatus === 'restricted') {
      return {
        content,
        previousStatus,
        status: 'restricted',
        ageRating: cls.ageRating,
        flags: cls.flags,
        score: cls.score,
        confidence: cls.confidence,
        reason: cls.reason,
      };
    }

    // Run asynchronous SSRF-safe artwork scan
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.artworkTimeoutMs);
    this.artworkScansExecuted += 1;

    try {
      const artworkVerdict = await this.artworkScanner(content.artworkUrls, controller.signal);
      if (artworkVerdict.errored) {
        return {
          content,
          previousStatus,
          status: 'needs_recheck',
          ageRating: cls.ageRating,
          flags: Array.from(new Set<ContentFlag>([...cls.flags, ...artworkVerdict.flags])),
          score: 0.45,
          confidence: 0.4,
          reason: artworkVerdict.reason || 'ARTWORK_SCAN_TRANSIENT_ERROR',
        };
      }

      if (!artworkVerdict.safe) {
        const mergedFlags = Array.from(
          new Set<ContentFlag>([...cls.flags, ...artworkVerdict.flags])
        );
        return {
          content,
          previousStatus,
          status: 'blocked',
          ageRating: artworkVerdict.prohibited ? '18+' : cls.ageRating,
          flags: mergedFlags,
          score: artworkVerdict.prohibited ? 0.95 : 0.85,
          confidence: 0.9,
          reason: artworkVerdict.reason || 'BLOCKED_ARTWORK_POLICY',
        };
      }

      return {
        content,
        previousStatus,
        status: 'approved',
        ageRating: cls.ageRating,
        flags: [],
        score: cls.score,
        confidence: cls.confidence,
        reason: 'APPROVED_METADATA_AND_ARTWORK_VERIFIED',
      };
    } catch {
      return {
        content,
        previousStatus,
        status: 'needs_recheck',
        ageRating: cls.ageRating,
        flags: ['unknown_content'],
        score: 0.45,
        confidence: 0.35,
        reason: 'ARTWORK_SCAN_TIMEOUT_OR_NETWORK',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async processBatch(batch: NormalizedContent[]): Promise<void> {
    const batchStart = performance.now();
    const results: Array<{
      content: NormalizedContent;
      previousStatus: ModerationStatus | null;
      status: ModerationStatus;
      ageRating: string;
      flags: ContentFlag[];
      score: number;
      confidence: number;
      reason: string | null;
    }> = [];

    let cursor = 0;
    const workerCount = Math.min(this.workerConcurrency, batch.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < batch.length) {
        const idx = cursor;
        cursor += 1;
        const item = batch[idx];
        if (!item) continue;
        results.push(await this.evaluateCandidateInBackground(item));
      }
    });
    await Promise.all(workers);

    const now = Date.now();
    this.repository.batchUpdateDecisions(
      results.map((r) => ({
        contentId: r.content.contentId,
        providerId: r.content.providerId,
        previousStatus: r.previousStatus,
        status: r.status,
        ageRating: r.ageRating,
        flags: r.flags,
        score: r.score,
        confidence: r.confidence,
        reason: r.reason,
        reviewedAt: r.status === 'approved' || r.status === 'blocked' || r.status === 'restricted' ? now : null,
        reviewedBy: 'system:worker',
        policyVersion: POLICY_VERSION,
        auditAction: 'worker_artwork_scan',
        auditActor: 'system:worker',
      }))
    );

    for (const r of results) {
      if (r.status === 'blocked' || r.status === 'needs_recheck') {
        this.cache.invalidate(r.content.contentId);
      }
      this.cache.set({
        contentId: r.content.contentId,
        status: r.status,
        flags: r.flags,
        metadataHash: r.content.metadataHash,
        artworkHash: r.content.artworkHash,
        policyVersion: POLICY_VERSION,
        reason: r.reason,
        updatedAt: now,
      });

      this.totalScanned += 1;
      if (r.status === 'approved') this.approvedTotal += 1;
      else if (r.status === 'restricted') this.restrictedTotal += 1;
      else if (r.status === 'blocked') this.blockedTotal += 1;
      else if (r.status === 'pending_review') this.pendingTotal += 1;
      else if (r.status === 'needs_recheck') this.recheckTotal += 1;
    }

    const batchDurationMs = performance.now() - batchStart;
    this.batchesProcessed += 1;
    this.totalWorkerBusyMs += batchDurationMs;
    this.batchDurationWindow.record(batchDurationMs);
  }

  // ===========================================================================
  // Admin Moderation Management (Authenticated, Audited, Policy-Safe)
  // ===========================================================================

  public adminListRecords(filter: AdminListFilter) {
    return this.repository.listForAdmin(filter);
  }

  public adminGetRecordDetail(contentId: string): {
    record: ModerationRecord;
    history: ModerationAuditEntry[];
  } | null {
    const record = this.repository.getById(contentId);
    if (!record) return null;
    const history = this.repository.getAuditHistory(contentId, 50);
    return { record, history };
  }

  public adminGetRecentHistory(limit = 50): ModerationAuditEntry[] {
    return this.repository.getRecentAuditLogs(limit);
  }

  public adminApprove(
    contentId: string,
    actor: string,
    note?: string
  ): { ok: boolean; code?: string; message: string; record?: ModerationRecord } {
    const existing = this.repository.getById(contentId);
    if (!existing) {
      return {
        ok: false,
        code: 'CONTENT_NOT_FOUND',
        message: 'Content ID tidak ditemukan di database moderasi.',
      };
    }

    const existingFlags = parseContentFlags(existing.content_flags);
    // Re-run classifier to guarantee immutable policy floor against prohibited adult/sexual content
    const normalized = recordToNormalized(existing);
    const freshCls = classifyContent(normalized);
    const combinedFlags = Array.from(new Set<ContentFlag>([...existingFlags, ...freshCls.flags]));

    const overrideCheck = canAdminApproveContent({
      flags: combinedFlags,
      reason: existing.moderation_reason || freshCls.reason,
    });

    if (!overrideCheck.allowed || freshCls.prohibited) {
      return {
        ok: false,
        code: 'POLICY_OVERRIDE_FORBIDDEN',
        message:
          overrideCheck.denialReason ||
          'Override ditolak: konten melanggar kebijakan keamanan permanen (konten dewasa/seksual dilarang).',
      };
    }

    const now = Date.now();
    const cleanReason = note?.trim()
      ? `ADMIN_APPROVED: ${note.trim().slice(0, 200)}`
      : 'ADMIN_APPROVED_MANUAL_REVIEW';

    this.repository.batchUpdateDecisions([
      {
        contentId: existing.content_id,
        providerId: existing.provider_id,
        previousStatus: existing.moderation_status,
        status: 'approved',
        ageRating: existing.age_rating === 'UNRATED' ? 'PG-13' : existing.age_rating,
        flags: [],
        score: 0.01,
        confidence: 1.0,
        reason: cleanReason,
        reviewedAt: now,
        reviewedBy: `admin:${actor}`,
        policyVersion: POLICY_VERSION,
        auditAction: 'admin_approve',
        auditActor: `admin:${actor}`,
      },
    ]);

    this.cache.set({
      contentId: existing.content_id,
      status: 'approved',
      flags: [],
      metadataHash: existing.metadata_hash,
      artworkHash: existing.artwork_hash,
      policyVersion: POLICY_VERSION,
      reason: cleanReason,
      updatedAt: now,
    });

    return {
      ok: true,
      message: 'Konten berhasil disetujui dan dapat tampil pada katalog publik.',
      record: this.repository.getById(contentId) ?? undefined,
    };
  }

  public adminBlock(
    contentId: string,
    actor: string,
    reason?: string,
    extraFlags?: ContentFlag[]
  ): { ok: boolean; code?: string; message: string; record?: ModerationRecord } {
    const existing = this.repository.getById(contentId);
    if (!existing) {
      return {
        ok: false,
        code: 'CONTENT_NOT_FOUND',
        message: 'Content ID tidak ditemukan di database moderasi.',
      };
    }

    const now = Date.now();
    const existingFlags = parseContentFlags(existing.content_flags);
    const mergedFlags = Array.from(
      new Set<ContentFlag>([
        ...existingFlags,
        ...(Array.isArray(extraFlags) ? extraFlags : []),
      ])
    );
    const blockReason = reason?.trim()
      ? `ADMIN_BLOCKED: ${reason.trim().slice(0, 240)}`
      : 'ADMIN_BLOCKED_MANUAL_MODERATION';

    this.repository.batchUpdateDecisions([
      {
        contentId: existing.content_id,
        providerId: existing.provider_id,
        previousStatus: existing.moderation_status,
        status: 'blocked',
        ageRating: '18+',
        flags: mergedFlags,
        score: 1.0,
        confidence: 1.0,
        reason: blockReason,
        reviewedAt: now,
        reviewedBy: `admin:${actor}`,
        policyVersion: POLICY_VERSION,
        auditAction: 'admin_block',
        auditActor: `admin:${actor}`,
      },
    ]);

    // Immediately invalidate cache + propagate invalidation to upstream caches & active stream tokens
    this.cache.invalidate(existing.content_id);
    this.cache.set({
      contentId: existing.content_id,
      status: 'blocked',
      flags: mergedFlags,
      metadataHash: existing.metadata_hash,
      artworkHash: existing.artwork_hash,
      policyVersion: POLICY_VERSION,
      reason: blockReason,
      updatedAt: now,
    });

    return {
      ok: true,
      message: 'Konten diblokir secara global dan seluruh cache serta token stream telah diinvalidasi.',
      record: this.repository.getById(contentId) ?? undefined,
    };
  }

  public adminEmergencyBlock(params: {
    contentId?: string;
    providerId?: string;
    link?: string;
    reason?: string;
    flags?: ContentFlag[];
    actor: string;
  }): { ok: boolean; contentId: string; message: string; record?: ModerationRecord } {
    const resolvedId =
      params.contentId?.trim() ||
      (params.providerId && params.link
        ? buildContentId(params.providerId, params.link)
        : '');

    if (!resolvedId) {
      return {
        ok: false,
        contentId: '',
        message: 'Berikan contentId atau pasangan providerId + link untuk emergency block.',
      };
    }

    const existing = this.repository.getById(resolvedId);
    if (existing) {
      const res = this.adminBlock(
        resolvedId,
        params.actor,
        params.reason || 'EMERGENCY_BLOCK',
        params.flags
      );
      return {
        ok: res.ok,
        contentId: resolvedId,
        message: res.message,
        record: res.record,
      };
    }

    const now = Date.now();
    const providerId = (params.providerId || resolvedId.split(':')[0] || 'unknown').toLowerCase();
    const canonicalLink = canonicalizeLink(params.link || resolvedId);
    const flags: ContentFlag[] =
      Array.isArray(params.flags) && params.flags.length > 0 ? params.flags : ['adult_content'];
    const reason = params.reason?.trim()
      ? `EMERGENCY_BLOCK: ${params.reason.trim().slice(0, 240)}`
      : 'EMERGENCY_BLOCK_BY_ADMIN';

    const synthetic: NormalizedContent = {
      contentId: resolvedId,
      providerId,
      canonicalLink,
      contentType: 'unknown',
      title: `[Emergency Blocked] ${resolvedId}`,
      originalTitle: '',
      synopsis: '',
      description: '',
      genres: [],
      tags: [],
      ageRating: '18+',
      contentWarnings: [],
      artworkUrls: [],
      primaryArtworkUrl: '',
      duplicateKey: '',
      metadataHash: 'emergency-block',
      artworkHash: 'no-artwork',
      hasMinimalMetadata: false,
    };

    this.repository.batchUpsertRecords(
      [
        {
          content: synthetic,
          status: 'blocked',
          ageRating: '18+',
          flags,
          score: 1.0,
          confidence: 1.0,
          reason,
          reviewedAt: now,
          reviewedBy: `admin:${params.actor}`,
          policyVersion: POLICY_VERSION,
        },
      ],
      [
        {
          contentId: resolvedId,
          providerId,
          previousStatus: null,
          newStatus: 'blocked',
          action: 'emergency_block',
          actor: `admin:${params.actor}`,
          reason,
          flags,
          score: 1.0,
          policyVersion: POLICY_VERSION,
        },
      ]
    );

    this.cache.invalidate(resolvedId);
    this.cache.set({
      contentId: resolvedId,
      status: 'blocked',
      flags,
      metadataHash: 'emergency-block',
      artworkHash: 'no-artwork',
      policyVersion: POLICY_VERSION,
      reason,
      updatedAt: now,
    });

    return {
      ok: true,
      contentId: resolvedId,
      message: 'Emergency block berhasil diterapkan secara global.',
      record: this.repository.getById(resolvedId) ?? undefined,
    };
  }

  public adminTriggerRecheck(
    contentId: string,
    actor: string,
    reason?: string
  ): { ok: boolean; code?: string; message: string; record?: ModerationRecord } {
    const existing = this.repository.getById(contentId);
    if (!existing) {
      return {
        ok: false,
        code: 'CONTENT_NOT_FOUND',
        message: 'Content ID tidak ditemukan.',
      };
    }

    const now = Date.now();
    const recheckReason = reason?.trim()
      ? `ADMIN_RECHECK: ${reason.trim().slice(0, 200)}`
      : 'ADMIN_TRIGGERED_REEVALUATION';

    this.repository.batchUpdateDecisions([
      {
        contentId: existing.content_id,
        providerId: existing.provider_id,
        previousStatus: existing.moderation_status,
        status: 'needs_recheck',
        ageRating: existing.age_rating,
        flags: parseContentFlags(existing.content_flags),
        score: existing.moderation_score,
        confidence: existing.confidence,
        reason: recheckReason,
        reviewedAt: null,
        reviewedBy: `admin:${actor}`,
        policyVersion: POLICY_VERSION,
        auditAction: 'admin_recheck',
        auditActor: `admin:${actor}`,
      },
    ]);

    this.cache.invalidate(existing.content_id);
    const normalized = recordToNormalized(existing);
    if (normalized.hasMinimalMetadata) {
      this.pendingQueue.set(existing.content_id, normalized);
      if (this.autoStartWorker) {
        this.scheduleWorker();
      }
    }

    return {
      ok: true,
      message: 'Konten disembunyikan sementara (needs_recheck) dan dijadwalkan untuk evaluasi ulang.',
      record: this.repository.getById(contentId) ?? undefined,
    };
  }

  /**
   * Cache & Data Cleanup action (Section 11):
   * Clears all public caches, marks stale/unverified records for re-evaluation, and triggers worker.
   */
  public adminCleanupCachesAndReevaluate(actor: string): {
    ok: true;
    recheckMarked: number;
    queuedForScan: number;
    message: string;
  } {
    this.cache.clearAll();
    const recheckMarked = this.repository.markStalePolicyRecordsForRecheck();
    const rows = this.repository.getPendingOrRecheckRows(200);
    let queued = 0;
    for (const row of rows) {
      const normalized = recordToNormalized(row);
      if (normalized.hasMinimalMetadata) {
        this.pendingQueue.set(row.content_id, normalized);
        queued += 1;
      }
    }
    if (queued > 0 && this.autoStartWorker) {
      this.scheduleWorker();
    }

    this.repository.batchUpsertRecords([], [
      {
        contentId: '__global__',
        providerId: '__system__',
        previousStatus: null,
        newStatus: 'needs_recheck',
        action: 'admin_cache_cleanup_and_reevaluate',
        actor: `admin:${actor}`,
        reason: `Cleared caches; staleMarked=${recheckMarked}; queued=${queued}`,
        flags: [],
        score: 0,
        policyVersion: POLICY_VERSION,
      },
    ]);

    return {
      ok: true,
      recheckMarked,
      queuedForScan: queued,
      message: `Cache publik dibersihkan. ${recheckMarked} rekaman lama ditandai needs_recheck, ${queued} item masuk antrean evaluasi ulang.`,
    };
  }

  public explainIndexPlans() {
    return this.repository.explainIndexPlans();
  }

  public getMetrics(): ContentSafetyMetrics {
    const counts = this.repository.getStatusCounts();
    const cacheStats = this.cache.getStats();
    const errorRate = this.totalScanned > 0 ? this.recheckTotal / this.totalScanned : 0;
    const throughput =
      this.totalWorkerBusyMs > 0 ? (this.totalScanned / this.totalWorkerBusyMs) * 1000 : 0;

    return {
      policyVersion: POLICY_VERSION,
      audiencePolicy: this.audiencePolicy,
      cache: cacheStats,
      database: {
        totalRecords:
          counts.approved +
          counts.pending_review +
          counts.restricted +
          counts.blocked +
          counts.needs_recheck,
        approvedRecords: counts.approved,
        pendingReviewRecords: counts.pending_review,
        restrictedRecords: counts.restricted,
        blockedRecords: counts.blocked,
        needsRecheckRecords: counts.needs_recheck,
        auditLogCount: counts.auditLogCount,
        queryCount: this.repository.dbQueryWindow.getCount(),
        avgQueryDurationMs: Number(this.repository.dbQueryWindow.getAvg().toFixed(3)),
        p95QueryDurationMs: Number(this.repository.dbQueryWindow.getP95().toFixed(3)),
        maxQueryDurationMs: Number(this.repository.dbQueryWindow.getMax().toFixed(3)),
      },
      filter: {
        requestCount: this.filterLatencyWindow.getCount(),
        avgLatencyMs: Number(this.filterLatencyWindow.getAvg().toFixed(3)),
        p95LatencyMs: Number(this.filterLatencyWindow.getP95().toFixed(3)),
        maxLatencyMs: Number(this.filterLatencyWindow.getMax().toFixed(3)),
      },
      worker: {
        queueDepth: this.pendingQueue.size,
        isProcessing: this.workerRunning,
        batchesProcessed: this.batchesProcessed,
        totalScanned: this.totalScanned,
        artworkScansExecuted: this.artworkScansExecuted,
        artworkScansSkippedUnchanged: this.artworkScansSkippedUnchanged,
        approvedTotal: this.approvedTotal,
        restrictedTotal: this.restrictedTotal,
        blockedTotal: this.blockedTotal,
        pendingTotal: this.pendingTotal,
        recheckTotal: this.recheckTotal,
        errorRate: Number(errorRate.toFixed(4)),
        avgBatchDurationMs: Number(this.batchDurationWindow.getAvg().toFixed(3)),
        p95BatchDurationMs: Number(this.batchDurationWindow.getP95().toFixed(3)),
        throughputItemsPerSec: Number(throughput.toFixed(2)),
      },
    };
  }

  public close(): void {
    if (this.workerTimer) {
      clearTimeout(this.workerTimer);
      this.workerTimer = null;
    }
    this.repository.close();
  }
}

export const moderationService = new ModerationService();
