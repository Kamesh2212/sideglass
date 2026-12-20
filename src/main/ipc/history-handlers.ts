import type { CredentialsStatus } from '../../shared/credentials';
import type { HistoryState } from '../../shared/history';
import type { Handlers } from '../../shared/ipc';
import type { HistoryKey } from '../../services/storage/history-key';
import type { ProviderKeys } from '../provider-keys';

type HistoryChannels = 'history:status' | 'history:clear';
type HistoryLike = Pick<HistoryKey, 'open' | 'current' | 'clear'>;

const same = (a: HistoryState | null, b: HistoryState) => JSON.stringify(a) === JSON.stringify(b);

/**
 * `status` waits for the first `open()` (start-up never does), and tries again only while locked. Both announce a
 * change of state to the page.
 */
export function createHistoryHandlers(
  history: HistoryLike,
  onChanged: (state: HistoryState) => void,
): Pick<Handlers, HistoryChannels> {
  return {
    'history:status': async () => {
      const before = history.current();
      if (before?.state === 'ready') return before;
      const next = await history.open();
      if (!same(before, next)) onChanged(next);
      return next;
    },
    'history:clear': async () => {
      const next = await history.clear();
      onChanged(next);
      return next;
    },
  };
}

/**
 * Resetting a damaged keys file also drops the data key, so the history is looked at again and the page told.
 * Only `reset` is wrapped; the rest of `keys` is passed through.
 */
export function withHistoryRefresh<K extends Pick<ProviderKeys, 'reset'>>(
  keys: K,
  history: Pick<HistoryKey, 'open'>,
  onChanged: (state: HistoryState) => void,
): K {
  return {
    ...keys,
    reset: async (): Promise<CredentialsStatus> => {
      const status = await keys.reset();
      onChanged(await history.open());
      return status;
    },
  };
}
