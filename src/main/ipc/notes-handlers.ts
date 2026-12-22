import type { Handlers } from '../../shared/ipc';
import type { NotesService } from '../../services/notes/notes-service';

type NotesChannels = 'notes:generate' | 'notes:draft' | 'notes:stop' | 'notes:get' | 'notes:update';

export interface NotesHandlerDeps {
  service: Pick<NotesService, 'generate' | 'draft' | 'stop' | 'get' | 'update'>;
  /** Throws `AppFailure('history_locked')` while the history cannot be read. */
  ensureReady: () => void;
}

/** Thin: the service validates and stores; failures leave as `AppFailure` and `register.ts` turns them into results. */
export function createNotesHandlers(deps: NotesHandlerDeps): Pick<Handlers, NotesChannels> {
  const { service } = deps;
  return {
    'notes:generate': ({ sessionId }) => {
      deps.ensureReady();
      return service.generate(sessionId);
    },
    'notes:draft': ({ sessionId }) => {
      deps.ensureReady();
      return service.draft(sessionId);
    },
    'notes:stop': ({ sessionId }) => service.stop(sessionId),
    'notes:get': ({ sessionId }) => {
      deps.ensureReady();
      return service.get(sessionId);
    },
    'notes:update': (request) => {
      deps.ensureReady();
      return service.update(request);
    },
  };
}
