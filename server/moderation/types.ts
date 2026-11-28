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

export type AudiencePolicy = 'general_safe' | 'allow_restricted';

export type ModerationContentType = 'post' | 'movie' | 'series' | 'episode' | 'unknown';

export interface NormalizedContent {
  contentId: string;
  providerId: string;
  canonicalLink: string;
  contentType: ModerationContentType;
  title: string;
  originalTitle: string;
  synopsis: string;
  description: string;
  genres: string[];
  tags: string[];
  ageRating: string;
  contentWarnings: string[];
  artworkUrls: string[];
  primaryArtworkUrl: string;
  providerCategoryFilter?: string;
  duplicateKey: string;
  metadataHash: string;
  artworkHash: string;
  hasMinimalMetadata: boolean;
}

export interface ClassificationResult {
  recommendedStatus: ModerationStatus;
  flags: ContentFlag[];
  score: number;
  confidence: number;
  ageRating: string;
  reason: string;
  signals: string[];
  prohibited: boolean;
}

export interface ArtworkScanVerdict {
  safe: boolean;
  prohibited?: boolean;
  flags: ContentFlag[];
  reason: string | null;
  errored?: boolean;
  scannedUrls: number;
}

export interface ModerationRecord {
  content_id: string;
  provider_id: string;
  canonical_link: string;
  content_type: ModerationContentType;
  title: string;
  original_title: string;
  synopsis: string;
  genres_json: string;
  tags_json: string;
  artwork_urls_json: string;
  duplicate_key: string;
  moderation_status: ModerationStatus;
  age_rating: string;
  content_flags: string; // JSON array of ContentFlag
  moderation_score: number;
  confidence: number;
  moderation_reason: string | null;
  reviewed_at: number | null;
  reviewed_by: string | null;
  metadata_hash: string;
  artwork_hash: string;
  policy_version: string;
  created_at: number;
  updated_at: number;
}

export interface ModerationAuditEntry {
  id: number;
  content_id: string;
  provider_id: string;
  previous_status: ModerationStatus | null;
  new_status: ModerationStatus;
  action: string;
  actor: string;
  reason: string | null;
  flags_json: string;
  score: number;
  policy_version: string;
  created_at: number;
}

export interface FilterBatchResult<T> {
  approved: T[];
  totalInput: number;
  approvedCount: number;
  pendingCount: number;
  restrictedCount: number;
  blockedCount: number;
  needsRecheckCount: number;
  enqueuedCount: number;
  filterDurationMs: number;
  dbQueryDurationMs: number;
  cacheHits: number;
  cacheMisses: number;
}

export interface ContentSafetyMetrics {
  policyVersion: string;
  audiencePolicy: AudiencePolicy;
  cache: {
    size: number;
    maxEntries: number;
    hits: number;
    misses: number;
    hitRatio: number;
  };
  database: {
    totalRecords: number;
    approvedRecords: number;
    pendingReviewRecords: number;
    restrictedRecords: number;
    blockedRecords: number;
    needsRecheckRecords: number;
    auditLogCount: number;
    queryCount: number;
    avgQueryDurationMs: number;
    p95QueryDurationMs: number;
    maxQueryDurationMs: number;
  };
  filter: {
    requestCount: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    maxLatencyMs: number;
  };
  worker: {
    queueDepth: number;
    isProcessing: boolean;
    batchesProcessed: number;
    totalScanned: number;
    artworkScansExecuted: number;
    artworkScansSkippedUnchanged: number;
    approvedTotal: number;
    restrictedTotal: number;
    blockedTotal: number;
    pendingTotal: number;
    recheckTotal: number;
    errorRate: number;
    avgBatchDurationMs: number;
    p95BatchDurationMs: number;
    throughputItemsPerSec: number;
  };
}

export type ArtworkScannerFn = (
  artworkUrls: string[],
  signal: AbortSignal
) => Promise<ArtworkScanVerdict>;
