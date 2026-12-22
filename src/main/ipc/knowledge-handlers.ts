import type { Handlers } from '../../shared/ipc';
import type { KnowledgeService } from '../../services/knowledge/knowledge-service';

type KnowledgeChannels =
  | 'knowledge:add'
  | 'knowledge:addNote'
  | 'knowledge:updateNote'
  | 'knowledge:list'
  | 'knowledge:rename'
  | 'knowledge:delete'
  | 'knowledge:preview';

export interface KnowledgeHandlerDeps {
  service: Pick<KnowledgeService, 'addFiles' | 'addNote' | 'updateNote' | 'list' | 'rename' | 'delete' | 'preview'>;
  /** The file dialog (multi-select). Resolves with no paths when the user cancels. Runs in main. */
  pickFiles: () => Promise<string[]>;
  /** Throws `AppFailure('history_locked')` while the history key is not ready: the knowledge is encrypted with it. */
  ensureReady: () => void;
}

/** Thin: the service validates and stores; failures leave as `AppFailure` and `register.ts` turns them into results. */
export function createKnowledgeHandlers(deps: KnowledgeHandlerDeps): Pick<Handlers, KnowledgeChannels> {
  const { service } = deps;
  return {
    'knowledge:add': async () => {
      deps.ensureReady();
      const paths = await deps.pickFiles();
      return { items: await service.addFiles(paths) };
    },
    'knowledge:addNote': (request) => {
      deps.ensureReady();
      return service.addNote(request);
    },
    'knowledge:updateNote': (request) => {
      deps.ensureReady();
      return service.updateNote(request);
    },
    'knowledge:list': () => {
      deps.ensureReady();
      return service.list();
    },
    'knowledge:rename': ({ id, title }) => {
      deps.ensureReady();
      return service.rename(id, title);
    },
    'knowledge:delete': ({ id }) => {
      service.delete(id);
      return null;
    },
    'knowledge:preview': ({ id }) => {
      deps.ensureReady();
      return service.preview(id);
    },
  };
}
