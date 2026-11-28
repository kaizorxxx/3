/**
 * Compatibility facade re-exporting the centralized Moderation Engine.
 * All public API routes and background workers share the single `moderationService` instance.
 */
export {
  ModerationService,
  ModerationService as ContentSafetyService,
  moderationService,
  moderationService as contentSafetyService,
  type AccessVerdict,
  type ModerationServiceOptions,
  type ModerationServiceOptions as ContentSafetyOptions,
} from './moderation/moderationService.ts';
export {
  buildContentId,
  buildDuplicateKey,
  canonicalizeLink,
  computeArtworkHash,
  computeMetadataHash,
  computeMetadataHash as computeMetadataVersion,
  normalizeEpisode,
  normalizeInfo,
  normalizePost,
} from './moderation/metadataAnalyzer.ts';
export { classifyContent } from './moderation/contentClassifier.ts';
export { defaultArtworkModerationScanner } from './moderation/artworkModerationService.ts';
export {
  POLICY_VERSION,
  PROHIBITED_FLAGS,
  canAdminApproveContent,
  hasProhibitedFlags,
  isBlockedCategoryOrFilter,
  isBlockedSearchQuery,
  isPubliclyDisplayable,
  parseContentFlags,
} from './moderation/moderationPolicy.ts';
export type {
  ArtworkScanVerdict,
  ArtworkScannerFn,
  AudiencePolicy,
  ContentFlag,
  ContentSafetyMetrics,
  FilterBatchResult,
  ModerationAuditEntry,
  ModerationRecord,
  ModerationStatus,
  NormalizedContent,
} from './moderation/types.ts';
