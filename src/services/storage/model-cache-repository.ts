import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { ModelInfoSchema, type ModelInfo } from '../../shared/ai';
import type { ProviderId } from '../../shared/providers';

export interface ModelCacheEntry {
  models: ModelInfo[];
  /** Milliseconds since the epoch. */
  fetchedAt: number;
}

export interface ModelCacheRepository {
  /** The saved list, or null when there is none or the row cannot be read. */
  get(provider: ProviderId): ModelCacheEntry | null;
  set(provider: ProviderId, entry: ModelCacheEntry): void;
  clear(provider: ProviderId): void;
}

const ModelsSchema = z.array(ModelInfoSchema).min(1).max(2000);

/** Model lists are public information, so they are stored as they are. A row that does not validate counts as no cache. */
export function createModelCacheRepository(db: DatabaseSync): ModelCacheRepository {
  const select = db.prepare('SELECT models, fetched_at FROM model_cache WHERE provider = ?');
  const upsert = db.prepare(
    `INSERT INTO model_cache (provider, models, fetched_at) VALUES (?, ?, ?)
     ON CONFLICT(provider) DO UPDATE SET models = excluded.models, fetched_at = excluded.fetched_at`,
  );
  const remove = db.prepare('DELETE FROM model_cache WHERE provider = ?');

  return {
    get(provider) {
      const row = select.get(provider) as { models: string; fetched_at: number } | undefined;
      if (!row) return null;
      try {
        const models = ModelsSchema.safeParse(JSON.parse(row.models));
        if (!models.success || !Number.isFinite(row.fetched_at)) return null;
        return { models: models.data, fetchedAt: row.fetched_at };
      } catch {
        return null;
      }
    },
    set(provider, entry) {
      upsert.run(provider, JSON.stringify(entry.models), entry.fetchedAt);
    },
    clear(provider) {
      remove.run(provider);
    },
  };
}
