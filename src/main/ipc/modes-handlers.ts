import type { Handlers } from '../../shared/ipc';
import type { ModeRepository } from '../../services/storage/mode-repository';

type ModeChannels =
  'modes:list' | 'modes:create' | 'modes:update' | 'modes:setKnowledge' | 'modes:delete' | 'modes:duplicate';

export interface ModeHandlerDeps {
  repo: Pick<ModeRepository, 'list' | 'create' | 'update' | 'setUseKnowledge' | 'delete' | 'duplicate'>;
  /** After any change: the page reloads its list. */
  onChanged: () => void;
  /** After a mode was deleted: the selection moves to the default mode if it pointed at it. */
  onDeleted: (id: string) => void;
}

/** Thin: the repository validates and enforces the built-in rule; failures leave as `AppFailure`. */
export function createModeHandlers(deps: ModeHandlerDeps): Pick<Handlers, ModeChannels> {
  const { repo } = deps;
  return {
    'modes:list': () => repo.list(),
    'modes:create': (input) => {
      const mode = repo.create(input);
      deps.onChanged();
      return mode;
    },
    'modes:update': ({ id, ...input }) => {
      const mode = repo.update(id, input);
      deps.onChanged();
      return mode;
    },
    'modes:setKnowledge': ({ id, useKnowledge }) => {
      const mode = repo.setUseKnowledge(id, useKnowledge);
      deps.onChanged();
      return mode;
    },
    'modes:delete': ({ id }) => {
      repo.delete(id);
      deps.onDeleted(id);
      deps.onChanged();
      return null;
    },
    'modes:duplicate': ({ id }) => {
      const mode = repo.duplicate(id);
      deps.onChanged();
      return mode;
    },
  };
}
