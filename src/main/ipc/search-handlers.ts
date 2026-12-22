import type { Handlers } from '../../shared/ipc';
import type { SearchIndex } from '../../services/search/search-index';

export interface SearchHandlerDeps {
  index: Pick<SearchIndex, 'search'>;
  /** Throws `AppFailure('history_locked')` while the history key is not ready: everything searched is encrypted. */
  ensureReady: () => void;
}

/** Thin: the index validates nothing more than the contract already did. */
export function createSearchHandlers(deps: SearchHandlerDeps): Pick<Handlers, 'search:query'> {
  return {
    'search:query': async (request) => {
      deps.ensureReady();
      return deps.index.search(request);
    },
  };
}
