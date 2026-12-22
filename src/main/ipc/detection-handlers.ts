import type { Handlers } from '../../shared/ipc';
import type { DetectionTarget } from '../../services/detection/models';
import type { DetectionRepository } from '../../services/storage/detection-repository';

type DetectionChannels = 'detection:list' | 'detection:dismiss' | 'detection:model';

export interface DetectionHandlerDeps {
  repo: Pick<DetectionRepository, 'list' | 'setStatus'>;
  /** Throws `AppFailure('history_locked')` while the history cannot be read. */
  ensureReady: () => void;
  /** The model in use now, and whether it is the automatic default. */
  model: () => Promise<DetectionTarget & { automatic: boolean }>;
}

export function createDetectionHandlers(deps: DetectionHandlerDeps): Pick<Handlers, DetectionChannels> {
  return {
    'detection:list': ({ sessionId }) => {
      deps.ensureReady();
      return deps.repo.list(sessionId);
    },
    'detection:dismiss': ({ id }) => {
      deps.ensureReady();
      return deps.repo.setStatus(id, 'dismissed');
    },
    'detection:model': () => deps.model(),
  };
}
