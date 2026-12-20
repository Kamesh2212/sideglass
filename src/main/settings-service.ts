import type { SettingsRepository } from '../services/storage/settings-repository';
import type { Settings, SettingsPatch } from '../shared/settings';

export type SettingsListener = (next: Settings, previous: Settings) => void;

export interface SettingsService {
  get(): Settings;
  update(patch: SettingsPatch): Settings;
  /** Returns the function that removes the listener. */
  onChange(listener: SettingsListener): () => void;
}

export function createSettingsService(repository: SettingsRepository): SettingsService {
  const listeners = new Set<SettingsListener>();
  return {
    get: () => repository.getAll(),
    update(patch) {
      const previous = repository.getAll();
      const next = repository.update(patch);
      if (JSON.stringify(next) !== JSON.stringify(previous)) {
        for (const listener of [...listeners]) {
          try {
            listener(structuredClone(next), structuredClone(previous));
          } catch {
            // One failing subscriber must not stop the others or fail the update.
          }
        }
      }
      return next;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
