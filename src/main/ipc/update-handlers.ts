import type { Handlers } from '../../shared/ipc';
import type { Updater } from '../updater';

export function createUpdateHandlers(
  updater: Pick<Updater, 'status' | 'check' | 'restart'>,
): Pick<Handlers, 'update:status' | 'update:check' | 'update:restart'> {
  return {
    'update:status': () => updater.status(),
    'update:check': () => updater.check(),
    'update:restart': () => {
      updater.restart();
    },
  };
}
