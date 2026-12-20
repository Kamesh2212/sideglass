import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SETTINGS,
  SETTING_KEYS,
  SettingsPatchSchema,
  settingSchemas,
  type SettingKey,
  type Settings,
  type SettingsPatch,
} from '../../shared/settings';

export interface SettingsRepositoryOptions {
  now: () => number;
  /** Called with the key (never the value) when a stored value is unusable. */
  onInvalid: (key: SettingKey) => void;
}

export interface SettingsRepository {
  getAll(): Settings;
  update(patch: SettingsPatch): Settings;
}

export function createSettingsRepository(db: DatabaseSync, options: SettingsRepositoryOptions): SettingsRepository {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const stored = new Map(rows.map((r) => [r.key, r.value]));

  function load(): Settings {
    const result: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const key of SETTING_KEYS) {
      const raw = stored.get(key);
      if (raw === undefined) continue;
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw);
      } catch {
        options.onInvalid(key);
        continue;
      }
      const checked = settingSchemas[key].safeParse(parsedJson);
      if (checked.success) result[key] = checked.data;
      else options.onInvalid(key);
    }
    return result as unknown as Settings;
  }

  let current = load();
  const snapshot = (): Settings => structuredClone(current);

  const upsert = db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );

  return {
    getAll: snapshot,
    update(patch) {
      const valid = SettingsPatchSchema.parse(patch);
      const entries = SETTING_KEYS.flatMap((key) => (valid[key] === undefined ? [] : [[key, valid[key]] as const]));
      const at = options.now();
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const [key, value] of entries) upsert.run(key, JSON.stringify(value), at);
        db.exec('COMMIT');
      } catch (error) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // the transaction may already be gone
        }
        throw error;
      }
      // Memory changes only after the commit.
      const next: Record<string, unknown> = { ...current };
      for (const [key, value] of entries) {
        next[key] = value;
        stored.set(key, JSON.stringify(value));
      }
      current = next as unknown as Settings;
      return snapshot();
    },
  };
}
