import type { Handlers } from '../../shared/ipc';
import type { ModelCatalog } from '../../services/ai/model-catalog';

export function createModelHandlers(catalog: Pick<ModelCatalog, 'list'>): Pick<Handlers, 'models:list'> {
  return {
    'models:list': ({ provider, refresh }) => catalog.list(provider, { refresh: refresh === true }),
  };
}
