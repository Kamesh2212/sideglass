import { AppFailure } from '../../shared/errors';
import type { ExportFormat } from '../../shared/conversations';
import type { Handlers } from '../../shared/ipc';
import { EXPORT_EXTENSION, safeFileName } from '../../services/chat/export';
import { formatSessionExport } from '../../services/sessions/export';
import type { NotesRecord } from '../../shared/notes';
import type { SessionRuntime } from '../../shared/sessions';
import type { SessionManager } from '../../services/sessions/session-manager';
import type { SessionRepository } from '../../services/storage/session-repository';

type SessionChannels =
  | 'sessions:start'
  | 'sessions:pause'
  | 'sessions:resume'
  | 'sessions:stop'
  | 'sessions:active'
  | 'sessions:list'
  | 'sessions:get'
  | 'sessions:rename'
  | 'sessions:delete'
  | 'sessions:export';

export interface SessionHandlerDeps {
  repo: Pick<SessionRepository, 'sessions' | 'segments'>;
  manager: SessionManager;
  /** Throws `AppFailure('history_locked')` while the history cannot be read. */
  ensureReady: () => void;
  /** Resolves with the chosen path, or null when the user cancelled. */
  chooseFile: (defaultName: string, format: ExportFormat) => Promise<string | null>;
  writeFile: (path: string, text: string) => Promise<void>;
  /** Runs before a start: the microphone test releases the microphone. */
  beforeStart?: () => Promise<void>;
  /** The saved notes of a session, for the export (issue 19). */
  notes?: (sessionId: string) => NotesRecord | null;
  /** The user stopped the session (not a quit, a delete or a clear). Must not throw or wait. */
  onStopped?: (runtime: SessionRuntime) => void;
  /** A session is about to be deleted: its notes job is abandoned. */
  onDeleting?: (sessionId: string) => void;
  /** The list of past sessions changed (renamed or deleted). */
  onChanged: () => void;
  now: () => Date;
}

export function createSessionHandlers(deps: SessionHandlerDeps): Pick<Handlers, SessionChannels> {
  const { repo, manager } = deps;
  return {
    'sessions:start': async () => {
      await deps.beforeStart?.();
      return manager.start();
    },
    'sessions:pause': () => manager.pause(),
    'sessions:resume': () => manager.resume(),
    'sessions:stop': async () => {
      const stopped = await manager.stop();
      try {
        deps.onStopped?.(stopped);
      } catch {
        // Writing notes is a bonus; it never breaks stopping.
      }
      return stopped;
    },
    'sessions:active': () => manager.runtime(),
    'sessions:list': () => {
      deps.ensureReady();
      return repo.sessions.list();
    },
    'sessions:get': ({ id }) => {
      deps.ensureReady();
      return { session: repo.sessions.get(id), segments: repo.segments.list(id) };
    },
    'sessions:rename': ({ id, title }) => {
      deps.ensureReady();
      const renamed = repo.sessions.rename(id, title);
      manager.sessionChanged(renamed);
      deps.onChanged();
      return renamed;
    },
    'sessions:delete': async ({ id }) => {
      deps.ensureReady();
      repo.sessions.get(id); // not_found before anything is stopped
      // An active session is stopped first, so nothing is written into the session that is being deleted.
      if (manager.runtime().session?.id === id) await manager.stopIfActive();
      deps.onDeleting?.(id);
      repo.sessions.delete(id);
      manager.sessionDeleted(id);
      deps.onChanged();
      return null;
    },
    'sessions:export': async ({ id, format }) => {
      deps.ensureReady();
      const session = repo.sessions.get(id);
      const segments = repo.segments.list(id);
      const chosen = await deps.chooseFile(`${safeFileName(session.title)}.${EXPORT_EXTENSION[format]}`, format);
      if (chosen === null) return { saved: false, path: null };
      try {
        await deps.writeFile(
          chosen,
          formatSessionExport(format, session, segments, deps.now(), deps.notes?.(id) ?? null),
        );
      } catch {
        throw new AppFailure('storage_failed', 'The file could not be saved. Check the folder and try again.', true);
      }
      return { saved: true, path: chosen };
    },
  };
}
