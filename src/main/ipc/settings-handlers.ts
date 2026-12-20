import type { Handlers } from '../../shared/ipc';
import type { SettingsService } from '../settings-service';
import { AppFailure } from '../../shared/errors';

export function createSettingsHandlers(settings: SettingsService): Pick<Handlers, 'settings:get' | 'settings:update'> {
  return {
    'settings:get': () => settings.get(),
    'settings:update': (patch) => {
      try {
        return settings.update(patch);
      } catch {
        throw new AppFailure('storage_failed', 'Your settings could not be saved.', true);
      }
    },
  };
}
