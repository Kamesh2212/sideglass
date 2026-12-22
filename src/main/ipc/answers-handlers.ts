import type { Handlers } from '../../shared/ipc';
import type { AnswerService } from '../../services/answers/answer-service';

type AnswerChannels = 'answers:start' | 'answers:refine' | 'answers:stop' | 'answers:list';

export interface AnswerHandlerDeps {
  service: Pick<AnswerService, 'start' | 'refine' | 'stop' | 'list'>;
  /** Throws `AppFailure('history_locked')` while the history cannot be read. */
  ensureReady: () => void;
}

/** Thin: the service validates and stores; failures leave as `AppFailure` and `register.ts` turns them into results. */
export function createAnswerHandlers(deps: AnswerHandlerDeps): Pick<Handlers, AnswerChannels> {
  const { service } = deps;
  return {
    'answers:start': (request) => {
      deps.ensureReady();
      return service.start(request);
    },
    'answers:refine': (request) => {
      deps.ensureReady();
      return service.refine(request);
    },
    'answers:stop': ({ sessionId }) => service.stop(sessionId),
    'answers:list': ({ sessionId }) => {
      deps.ensureReady();
      return service.list(sessionId);
    },
  };
}
