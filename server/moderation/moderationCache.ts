import type { ContentFlag, ModerationStatus } from './types.ts';

export interface CachedModerationEntry {
  contentId: string;
  status: ModerationStatus;
  flags: ContentFlag[];
  metadataHash: string;
  artworkHash: string;
  policyVersion: string;
  reason: string | null;
  updatedAt: number;
  expiresAt: number;
}

export type InvalidationListener = (contentId: string | '*') => void;

/**
 * Bounded L1 in-memory TTL cache for moderation verdicts with explicit invalidation hooks
 * so public catalog/search/meta caches and active stream tokens react immediately when
 * content is blocked or marked needs_recheck.
 */
export class ModerationCache {
  private readonly store = new Map<string, CachedModerationEntry>();
  private readonly listeners = new Set<InvalidationListener>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private hits = 0;
  private misses = 0;

  constructor(options?: { ttlMs?: number; maxEntries?: number }) {
    this.ttlMs = options?.ttlMs ?? 10 * 60 * 1000;
    this.maxEntries = options?.maxEntries ?? 10_000;
  }

  public onInvalidate(listener: InvalidationListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyInvalidation(contentId: string | '*'): void {
    for (const listener of this.listeners) {
      try {
        listener(contentId);
      } catch {
        // Never allow a cache listener error to break moderation updates
      }
    }
  }

  public get(contentId: string): CachedModerationEntry | null {
    const entry = this.store.get(contentId);
    if (!entry) {
      this.misses += 1;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(contentId);
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    return entry;
  }

  public peek(contentId: string): CachedModerationEntry | null {
    const entry = this.store.get(contentId);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(contentId);
      return null;
    }
    return entry;
  }

  public set(entry: Omit<CachedModerationEntry, 'expiresAt'>): void {
    if (this.store.size >= this.maxEntries && !this.store.has(entry.contentId)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(entry.contentId, {
      ...entry,
      expiresAt: Date.now() + this.ttlMs,
    });
  }

  public invalidate(contentId: string): void {
    this.store.delete(contentId);
    this.notifyInvalidation(contentId);
  }

  public clearAll(): void {
    this.store.clear();
    this.notifyInvalidation('*');
  }

  public getStats() {
    const total = this.hits + this.misses;
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      hitRatio: total > 0 ? Number((this.hits / total).toFixed(4)) : 0,
    };
  }
}
