import fs from 'fs';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { resolveConfinedPath } from '../security.ts';
import { buildContentId, canonicalizeLink, computeArtworkHash } from './metadataAnalyzer.ts';
import { POLICY_VERSION } from './moderationPolicy.ts';
import type {
  ContentFlag,
  ModerationAuditEntry,
  ModerationRecord,
  ModerationStatus,
  NormalizedContent,
} from './types.ts';

export class RollingMetricWindow {
  private readonly samples: number[] = [];
  private readonly capacity: number;
  private count = 0;
  private sum = 0;
  private max = 0;

  constructor(capacity = 500) {
    this.capacity = capacity;
  }

  record(valueMs: number): void {
    const safe = Number.isFinite(valueMs) && valueMs >= 0 ? valueMs : 0;
    this.count += 1;
    this.sum += safe;
    if (safe > this.max) this.max = safe;
    if (this.samples.length >= this.capacity) {
      this.samples.shift();
    }
    this.samples.push(safe);
  }

  getCount(): number {
    return this.count;
  }

  getAvg(): number {
    return this.count > 0 ? this.sum / this.count : 0;
  }

  getMax(): number {
    return this.max;
  }

  getP95(): number {
    if (this.samples.length === 0) return 0;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return sorted[idx];
  }
}

export interface UpsertDecisionInput {
  content: NormalizedContent;
  status: ModerationStatus;
  ageRating: string;
  flags: ContentFlag[];
  score: number;
  confidence: number;
  reason: string | null;
  reviewedAt: number | null;
  reviewedBy: string | null;
  policyVersion: string;
}

export interface AuditLogInput {
  contentId: string;
  providerId: string;
  previousStatus: ModerationStatus | null;
  newStatus: ModerationStatus;
  action: string;
  actor: string;
  reason: string | null;
  flags: ContentFlag[];
  score: number;
  policyVersion: string;
}

export interface AdminListFilter {
  status?: ModerationStatus | 'all';
  providerId?: string;
  q?: string;
  page?: number;
  limit?: number;
}

/**
 * Parameterized SQLite persistence layer for the centralized Content Moderation Engine.
 * Handles automatic migration from legacy v1 tables, unique constraints, indexes,
 * content link lineage (parent -> episodes/streams), audit trail, and admin credential hash.
 */
export class ModerationRepository {
  public readonly db: DatabaseSync;
  public readonly dbQueryWindow = new RollingMetricWindow(1000);
  public migrationSummary: { migratedFromV1: boolean; migratedRows: number; recheckMarkedRows: number } = {
    migratedFromV1: false,
    migratedRows: 0,
    recheckMarkedRows: 0,
  };

  private readonly stmtUpsertPending;
  private readonly stmtUpdateDecision;
  private readonly stmtInsertAudit;
  private readonly stmtSelectById;
  private readonly stmtSelectByProviderLink;
  private readonly stmtSelectByDuplicateKeyBlocked;
  private readonly stmtCountByStatus;
  private readonly stmtCountAuditLogs;
  private readonly stmtSelectPendingOrRecheck;
  private readonly stmtUpsertLinkMap;
  private readonly stmtSelectParentByChildLink;
  private readonly stmtMarkStalePolicyRecheck;
  private readonly stmtGetAdminCredential;
  private readonly stmtInsertAdminCredential;

  constructor(dbPath?: string) {
    const defaultDataDir = path.resolve(process.cwd(), 'data');
    const bundledDbPath = path.join(defaultDataDir, 'content_safety.db');
    let resolvedDbPath: string;

    if (dbPath === ':memory:') {
      resolvedDbPath = ':memory:';
    } else if (dbPath) {
      const confined = resolveConfinedPath(process.cwd(), dbPath);
      if (!confined) {
        throw new Error('Database path must stay within project directory.');
      }
      fs.mkdirSync(path.dirname(confined), { recursive: true });
      resolvedDbPath = confined;
    } else if (process.env.VERCEL === '1') {
      resolvedDbPath = this.prepareServerlessTempDb(bundledDbPath);
    } else {
      try {
        fs.mkdirSync(defaultDataDir, { recursive: true });
        fs.accessSync(defaultDataDir, fs.constants.W_OK);
        resolvedDbPath = bundledDbPath;
      } catch {
        resolvedDbPath = this.prepareServerlessTempDb(bundledDbPath);
      }
    }

    try {
      this.db = new DatabaseSync(resolvedDbPath);
    } catch {
      this.db = new DatabaseSync(':memory:');
    }
    this.initAndMigrateSchema();

    this.stmtUpsertPending = this.db.prepare(`
      INSERT INTO content_moderation (
        content_id, provider_id, canonical_link, content_type, title, original_title,
        synopsis, genres_json, tags_json, artwork_urls_json, duplicate_key,
        moderation_status, age_rating, content_flags, moderation_score, confidence,
        moderation_reason, reviewed_at, reviewed_by, metadata_hash, artwork_hash,
        policy_version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(content_id) DO UPDATE SET
        content_type = CASE WHEN excluded.content_type != 'post' THEN excluded.content_type ELSE content_moderation.content_type END,
        title = CASE WHEN excluded.title != '' THEN excluded.title ELSE content_moderation.title END,
        original_title = CASE WHEN excluded.original_title != '' THEN excluded.original_title ELSE content_moderation.original_title END,
        synopsis = CASE WHEN excluded.synopsis != '' THEN excluded.synopsis ELSE content_moderation.synopsis END,
        genres_json = CASE WHEN excluded.genres_json != '[]' THEN excluded.genres_json ELSE content_moderation.genres_json END,
        tags_json = CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE content_moderation.tags_json END,
        artwork_urls_json = CASE WHEN excluded.artwork_urls_json != '[]' THEN excluded.artwork_urls_json ELSE content_moderation.artwork_urls_json END,
        duplicate_key = CASE WHEN excluded.duplicate_key != '' THEN excluded.duplicate_key ELSE content_moderation.duplicate_key END,
        moderation_status = excluded.moderation_status,
        age_rating = excluded.age_rating,
        content_flags = excluded.content_flags,
        moderation_score = excluded.moderation_score,
        confidence = excluded.confidence,
        moderation_reason = excluded.moderation_reason,
        reviewed_at = excluded.reviewed_at,
        reviewed_by = excluded.reviewed_by,
        metadata_hash = excluded.metadata_hash,
        artwork_hash = excluded.artwork_hash,
        policy_version = excluded.policy_version,
        updated_at = excluded.updated_at
    `);

    this.stmtUpdateDecision = this.db.prepare(`
      UPDATE content_moderation
      SET moderation_status = ?,
          age_rating = ?,
          content_flags = ?,
          moderation_score = ?,
          confidence = ?,
          moderation_reason = ?,
          reviewed_at = ?,
          reviewed_by = ?,
          policy_version = ?,
          updated_at = ?
      WHERE content_id = ?
    `);

    this.stmtInsertAudit = this.db.prepare(`
      INSERT INTO moderation_audit_logs (
        content_id, provider_id, previous_status, new_status, action,
        actor, reason, flags_json, score, policy_version, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.stmtSelectById = this.db.prepare(`
      SELECT * FROM content_moderation WHERE content_id = ? LIMIT 1
    `);

    this.stmtSelectByProviderLink = this.db.prepare(`
      SELECT * FROM content_moderation WHERE provider_id = ? AND canonical_link = ? LIMIT 1
    `);

    this.stmtSelectByDuplicateKeyBlocked = this.db.prepare(`
      SELECT content_id, provider_id, moderation_status, content_flags, moderation_reason
      FROM content_moderation
      WHERE duplicate_key = ? AND duplicate_key != '' AND moderation_status = 'blocked'
      LIMIT 1
    `);

    this.stmtCountByStatus = this.db.prepare(`
      SELECT moderation_status, COUNT(*) as cnt
      FROM content_moderation
      GROUP BY moderation_status
    `);

    this.stmtCountAuditLogs = this.db.prepare(`
      SELECT COUNT(*) as cnt FROM moderation_audit_logs
    `);

    this.stmtSelectPendingOrRecheck = this.db.prepare(`
      SELECT * FROM content_moderation
      WHERE moderation_status IN ('pending_review', 'needs_recheck')
      ORDER BY updated_at ASC
      LIMIT ?
    `);

    this.stmtUpsertLinkMap = this.db.prepare(`
      INSERT INTO content_links_map (provider_id, child_link, parent_content_id, link_kind, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(provider_id, child_link) DO UPDATE SET
        parent_content_id = excluded.parent_content_id,
        link_kind = excluded.link_kind
    `);

    this.stmtSelectParentByChildLink = this.db.prepare(`
      SELECT parent_content_id FROM content_links_map
      WHERE provider_id = ? AND child_link = ?
      LIMIT 1
    `);

    this.stmtMarkStalePolicyRecheck = this.db.prepare(`
      UPDATE content_moderation
      SET moderation_status = 'needs_recheck',
          moderation_reason = 'POLICY_VERSION_UPDATED_RECHECK',
          updated_at = ?
      WHERE policy_version != ? AND moderation_status NOT IN ('blocked', 'needs_recheck')
    `);

    this.stmtGetAdminCredential = this.db.prepare(`
      SELECT id, password_hash, salt, created_at FROM admin_credentials WHERE id = 1 LIMIT 1
    `);

    this.stmtInsertAdminCredential = this.db.prepare(`
      INSERT INTO admin_credentials (id, password_hash, salt, created_at)
      VALUES (1, ?, ?, ?)
    `);
  }

  private initAndMigrateSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -16000;

      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      );
    `);

    // Detect any legacy v1 content_moderation table lacking v2 columns (policy_version / duplicate_key)
    const tableInfo = this.db
      .prepare(`PRAGMA table_info(content_moderation)`)
      .all() as Array<{ name: string }>;

    const hasLegacyV1 =
      tableInfo.length > 0 &&
      (!tableInfo.some((col) => col.name === 'policy_version') ||
        !tableInfo.some((col) => col.name === 'duplicate_key'));

    if (hasLegacyV1) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(`ALTER TABLE content_moderation RENAME TO content_moderation_v1_backup;`);
        this.createV2Tables();

        const now = Date.now();
        const oldRows = this.db
          .prepare(`SELECT * FROM content_moderation_v1_backup`)
          .all() as Array<Record<string, unknown>>;

        const insertMigrated = this.db.prepare(`
          INSERT OR IGNORE INTO content_moderation (
            content_id, provider_id, canonical_link, content_type, title, original_title,
            synopsis, genres_json, tags_json, artwork_urls_json, duplicate_key,
            moderation_status, age_rating, content_flags, moderation_score, confidence,
            moderation_reason, reviewed_at, reviewed_by, metadata_hash, artwork_hash,
            policy_version, created_at, updated_at
          ) VALUES (?, ?, ?, 'post', ?, ?, '', '[]', '[]', ?, '', ?, 'UNRATED', ?, ?, ?, ?, ?, 'migration_v1', ?, ?, ?, ?, ?)
        `);

        let migratedCount = 0;
        let recheckCount = 0;
        for (const row of oldRows) {
          const providerId = String(row.provider_id ?? row.provider ?? 'unknown')
            .trim()
            .toLowerCase();
          const rawLink = String(row.canonical_link ?? row.content_link ?? row.link ?? '').trim();
          const canonicalLink = canonicalizeLink(rawLink);
          const contentId = canonicalLink
            ? buildContentId(providerId, canonicalLink)
            : String(row.content_id ?? `${providerId}:legacy-${migratedCount}`);
          const title = String(row.title ?? '').trim();
          const imageUrl = String(row.image_url ?? '').trim();
          const legacyStatus = String(row.moderation_status ?? '');
          const legacyReason =
            typeof row.moderation_reason === 'string'
              ? row.moderation_reason
              : typeof row.reason === 'string'
                ? row.reason
                : null;
          const legacyVersion = String(row.metadata_version ?? row.metadata_hash ?? '');
          const createdAt = Number(row.created_at) || now;

          // Preserve explicit blocks under current policy; force all non-blocked v1 records to needs_recheck
          const isBlocked = legacyStatus === 'blocked';
          const mappedStatus: ModerationStatus = isBlocked ? 'blocked' : 'needs_recheck';
          if (!isBlocked) recheckCount += 1;

          const artworkUrls = imageUrl ? [imageUrl] : [];
          const artworkJson = JSON.stringify(artworkUrls);
          const artworkHash = computeArtworkHash(artworkUrls);

          insertMigrated.run(
            contentId,
            providerId,
            canonicalLink,
            title,
            title,
            artworkJson,
            mappedStatus,
            isBlocked ? JSON.stringify(['adult_content']) : '[]',
            isBlocked ? 0.95 : 0,
            isBlocked ? 0.9 : 0,
            legacyReason || (isBlocked ? 'MIGRATED_BLOCKED_FROM_V1' : 'MIGRATED_FROM_V1_RECHECK_REQUIRED'),
            isBlocked ? now : null,
            legacyVersion,
            artworkHash,
            isBlocked ? POLICY_VERSION : 'v1_legacy',
            createdAt,
            now
          );
          migratedCount += 1;
        }

        this.db.exec(`DROP TABLE content_moderation_v1_backup;`);
        this.db
          .prepare(
            `INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (2, 'strict_global_moderation_v2', ?)`
          )
          .run(now);
        this.db.exec('COMMIT');

        this.migrationSummary = {
          migratedFromV1: true,
          migratedRows: migratedCount,
          recheckMarkedRows: recheckCount,
        };
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    } else {
      this.createV2Tables();
      const now = Date.now();
      this.db
        .prepare(
          `INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (2, 'strict_global_moderation_v2', ?)`
        )
        .run(now);
    }
  }

  private createV2Tables(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS content_moderation (
        content_id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        canonical_link TEXT NOT NULL,
        content_type TEXT NOT NULL DEFAULT 'post',
        title TEXT NOT NULL DEFAULT '',
        original_title TEXT NOT NULL DEFAULT '',
        synopsis TEXT NOT NULL DEFAULT '',
        genres_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        artwork_urls_json TEXT NOT NULL DEFAULT '[]',
        duplicate_key TEXT NOT NULL DEFAULT '',
        moderation_status TEXT NOT NULL CHECK(
          moderation_status IN ('pending_review', 'approved', 'restricted', 'blocked', 'needs_recheck')
        ),
        age_rating TEXT NOT NULL DEFAULT 'UNRATED',
        content_flags TEXT NOT NULL DEFAULT '[]',
        moderation_score REAL NOT NULL DEFAULT 0,
        confidence REAL NOT NULL DEFAULT 0,
        moderation_reason TEXT,
        reviewed_at INTEGER,
        reviewed_by TEXT,
        metadata_hash TEXT NOT NULL,
        artwork_hash TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(provider_id, canonical_link)
      );

      CREATE INDEX IF NOT EXISTS idx_mod_content_id
        ON content_moderation(content_id);
      CREATE INDEX IF NOT EXISTS idx_mod_status
        ON content_moderation(moderation_status);
      CREATE INDEX IF NOT EXISTS idx_mod_status_updated
        ON content_moderation(moderation_status, updated_at);
      CREATE INDEX IF NOT EXISTS idx_mod_provider_status
        ON content_moderation(provider_id, moderation_status);
      CREATE INDEX IF NOT EXISTS idx_mod_duplicate_key
        ON content_moderation(duplicate_key);
      CREATE INDEX IF NOT EXISTS idx_mod_policy_version
        ON content_moderation(policy_version);

      CREATE TABLE IF NOT EXISTS moderation_audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        previous_status TEXT,
        new_status TEXT NOT NULL,
        action TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT,
        flags_json TEXT NOT NULL DEFAULT '[]',
        score REAL NOT NULL DEFAULT 0,
        policy_version TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_content_created
        ON moderation_audit_logs(content_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS content_links_map (
        provider_id TEXT NOT NULL,
        child_link TEXT NOT NULL,
        parent_content_id TEXT NOT NULL,
        link_kind TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE(provider_id, child_link)
      );

      CREATE INDEX IF NOT EXISTS idx_links_map_provider_child
        ON content_links_map(provider_id, child_link);
      CREATE INDEX IF NOT EXISTS idx_links_map_parent
        ON content_links_map(parent_content_id);

      CREATE TABLE IF NOT EXISTS admin_credentials (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  public markStalePolicyRecordsForRecheck(): number {
    const start = performance.now();
    const res = this.stmtMarkStalePolicyRecheck.run(Date.now(), POLICY_VERSION);
    this.dbQueryWindow.record(performance.now() - start);
    const changes = Number(res.changes || 0);
    this.migrationSummary.recheckMarkedRows += changes;
    return changes;
  }

  public batchFetchByIds(contentIds: string[]): {
    records: Map<string, ModerationRecord>;
    durationMs: number;
  } {
    const records = new Map<string, ModerationRecord>();
    if (contentIds.length === 0) return { records, durationMs: 0 };

    const start = performance.now();
    for (let i = 0; i < contentIds.length; i += 200) {
      const slice = contentIds.slice(i, i + 200);
      const placeholders = slice.map(() => '?').join(',');
      const stmt = this.db.prepare(
        `SELECT * FROM content_moderation WHERE content_id IN (${placeholders})`
      );
      const rows = stmt.all(...slice) as unknown as ModerationRecord[];
      for (const row of rows) {
        records.set(row.content_id, row);
      }
    }
    const durationMs = performance.now() - start;
    this.dbQueryWindow.record(durationMs);
    return { records, durationMs };
  }

  public getById(contentId: string): ModerationRecord | null {
    const start = performance.now();
    const row = this.stmtSelectById.get(contentId) as unknown as ModerationRecord | undefined;
    this.dbQueryWindow.record(performance.now() - start);
    return row ?? null;
  }

  public getByProviderAndLink(providerId: string, canonicalLink: string): ModerationRecord | null {
    const start = performance.now();
    const row = this.stmtSelectByProviderLink.get(
      providerId.toLowerCase(),
      canonicalLink
    ) as unknown as ModerationRecord | undefined;
    this.dbQueryWindow.record(performance.now() - start);
    return row ?? null;
  }

  public findBlockedDuplicate(duplicateKey: string): {
    content_id: string;
    provider_id: string;
    moderation_status: ModerationStatus;
    content_flags: string;
    moderation_reason: string | null;
  } | null {
    if (!duplicateKey) return null;
    const start = performance.now();
    const row = this.stmtSelectByDuplicateKeyBlocked.get(duplicateKey) as unknown as
      | {
          content_id: string;
          provider_id: string;
          moderation_status: ModerationStatus;
          content_flags: string;
          moderation_reason: string | null;
        }
      | undefined;
    this.dbQueryWindow.record(performance.now() - start);
    return row ?? null;
  }

  public batchUpsertRecords(entries: UpsertDecisionInput[], audits: AuditLogInput[] = []): number {
    if (entries.length === 0) return 0;
    const now = Date.now();
    const start = performance.now();
    this.db.exec('BEGIN');
    try {
      for (const entry of entries) {
        const c = entry.content;
        this.stmtUpsertPending.run(
          c.contentId,
          c.providerId,
          c.canonicalLink,
          c.contentType,
          c.title,
          c.originalTitle,
          c.synopsis,
          JSON.stringify(c.genres),
          JSON.stringify(c.tags),
          JSON.stringify(c.artworkUrls),
          c.duplicateKey,
          entry.status,
          entry.ageRating,
          JSON.stringify(entry.flags),
          entry.score,
          entry.confidence,
          entry.reason,
          entry.reviewedAt,
          entry.reviewedBy,
          c.metadataHash,
          c.artworkHash,
          entry.policyVersion,
          now,
          now
        );
      }

      for (const audit of audits) {
        this.stmtInsertAudit.run(
          audit.contentId,
          audit.providerId,
          audit.previousStatus,
          audit.newStatus,
          audit.action,
          audit.actor,
          audit.reason,
          JSON.stringify(audit.flags),
          audit.score,
          audit.policyVersion,
          now
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    const durationMs = performance.now() - start;
    this.dbQueryWindow.record(durationMs);
    return durationMs;
  }

  public batchUpdateDecisions(
    updates: Array<{
      contentId: string;
      providerId: string;
      previousStatus: ModerationStatus | null;
      status: ModerationStatus;
      ageRating: string;
      flags: ContentFlag[];
      score: number;
      confidence: number;
      reason: string | null;
      reviewedAt: number | null;
      reviewedBy: string | null;
      policyVersion: string;
      auditAction: string;
      auditActor: string;
    }>
  ): number {
    if (updates.length === 0) return 0;
    const now = Date.now();
    const start = performance.now();
    this.db.exec('BEGIN');
    try {
      for (const u of updates) {
        this.stmtUpdateDecision.run(
          u.status,
          u.ageRating,
          JSON.stringify(u.flags),
          u.score,
          u.confidence,
          u.reason,
          u.reviewedAt,
          u.reviewedBy,
          u.policyVersion,
          now,
          u.contentId
        );
        this.stmtInsertAudit.run(
          u.contentId,
          u.providerId,
          u.previousStatus,
          u.status,
          u.auditAction,
          u.auditActor,
          u.reason,
          JSON.stringify(u.flags),
          u.score,
          u.policyVersion,
          now
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    const durationMs = performance.now() - start;
    this.dbQueryWindow.record(durationMs);
    return durationMs;
  }

  public registerChildLinks(
    providerId: string,
    parentContentId: string,
    links: Array<{ childLink: string; linkKind: 'episodes_list' | 'episode' | 'play_link' }>
  ): void {
    if (links.length === 0) return;
    const now = Date.now();
    const normalizedProvider = providerId.toLowerCase();
    this.db.exec('BEGIN');
    try {
      for (const item of links) {
        if (!item.childLink) continue;
        this.stmtUpsertLinkMap.run(
          normalizedProvider,
          item.childLink,
          parentContentId,
          item.linkKind,
          now
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public findParentContentIdByChildLink(providerId: string, childLink: string): string | null {
    const row = this.stmtSelectParentByChildLink.get(
      providerId.toLowerCase(),
      childLink
    ) as { parent_content_id?: string } | undefined;
    return row?.parent_content_id ?? null;
  }

  public getPendingOrRecheckRows(limit: number): ModerationRecord[] {
    return this.stmtSelectPendingOrRecheck.all(limit) as unknown as ModerationRecord[];
  }

  public listForAdmin(filter: AdminListFilter): {
    items: ModerationRecord[];
    total: number;
    page: number;
    limit: number;
  } {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.min(100, Math.max(1, filter.limit ?? 25));
    const offset = (page - 1) * limit;

    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filter.status && filter.status !== 'all') {
      clauses.push('moderation_status = ?');
      params.push(filter.status);
    }

    if (filter.providerId && filter.providerId.trim()) {
      clauses.push('provider_id = ?');
      params.push(filter.providerId.trim().toLowerCase());
    }

    if (filter.q && filter.q.trim()) {
      const like = `%${filter.q.trim()}%`;
      clauses.push('(title LIKE ? OR content_id LIKE ? OR provider_id LIKE ? OR moderation_reason LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const countRow = this.db
      .prepare(`SELECT COUNT(*) as cnt FROM content_moderation ${whereSql}`)
      .get(...params) as { cnt?: number } | undefined;
    const total = Number(countRow?.cnt || 0);

    const items = this.db
      .prepare(
        `SELECT * FROM content_moderation ${whereSql} ORDER BY updated_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as ModerationRecord[];

    return { items, total, page, limit };
  }

  public getAuditHistory(contentId: string, limit = 50): ModerationAuditEntry[] {
    return this.db
      .prepare(
        `SELECT * FROM moderation_audit_logs WHERE content_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`
      )
      .all(contentId, limit) as unknown as ModerationAuditEntry[];
  }

  public getRecentAuditLogs(limit = 50): ModerationAuditEntry[] {
    return this.db
      .prepare(`SELECT * FROM moderation_audit_logs ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(limit) as unknown as ModerationAuditEntry[];
  }

  public getStatusCounts(): Record<ModerationStatus, number> & { auditLogCount: number } {
    const counts: Record<ModerationStatus, number> = {
      pending_review: 0,
      approved: 0,
      restricted: 0,
      blocked: 0,
      needs_recheck: 0,
    };

    const rows = this.stmtCountByStatus.all() as Array<{
      moderation_status: ModerationStatus;
      cnt: number;
    }>;
    for (const r of rows) {
      if (r.moderation_status in counts) {
        counts[r.moderation_status] = Number(r.cnt) || 0;
      }
    }

    const auditRow = this.stmtCountAuditLogs.get() as { cnt?: number } | undefined;
    return {
      ...counts,
      auditLogCount: Number(auditRow?.cnt || 0),
    };
  }

  public explainIndexPlans(): {
    byContentIdIn: string[];
    byStatus: string[];
    byProviderAndStatus: string[];
    byDuplicateKey: string[];
  } {
    const runExplain = (sql: string, params: string[]) => {
      const rows = this.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{
        detail?: string;
      }>;
      return rows.map((r) => String(r.detail || ''));
    };

    return {
      byContentIdIn: runExplain(
        'SELECT content_id, moderation_status FROM content_moderation WHERE content_id IN (?, ?)',
        ['a', 'b']
      ),
      byStatus: runExplain(
        'SELECT content_id FROM content_moderation WHERE moderation_status = ?',
        ['approved']
      ),
      byProviderAndStatus: runExplain(
        'SELECT content_id FROM content_moderation WHERE provider_id = ? AND moderation_status = ?',
        ['valorafilm', 'approved']
      ),
      byDuplicateKey: runExplain(
        'SELECT content_id FROM content_moderation WHERE duplicate_key = ?',
        ['imdb:tt1234567']
      ),
    };
  }

  public getAdminCredential(): { password_hash: string; salt: string; created_at: number } | null {
    const row = this.stmtGetAdminCredential.get() as
      | { password_hash: string; salt: string; created_at: number }
      | undefined;
    return row ?? null;
  }

  public saveInitialAdminCredential(passwordHash: string, salt: string): boolean {
    const existing = this.getAdminCredential();
    if (existing) return false;
    try {
      this.stmtInsertAdminCredential.run(passwordHash, salt, Date.now());
      return true;
    } catch {
      return false;
    }
  }

  private prepareServerlessTempDb(bundledDbPath: string): string {
    try {
      const tmpDbPath = path.join(os.tmpdir(), 'valora_content_safety.db');
      if (!fs.existsSync(tmpDbPath) && fs.existsSync(bundledDbPath)) {
        fs.copyFileSync(bundledDbPath, tmpDbPath);
      }
      return tmpDbPath;
    } catch {
      return ':memory:';
    }
  }

  public close(): void {
    this.db.close();
  }
}
