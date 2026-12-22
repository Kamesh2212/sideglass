import { AppFailure, type ErrorCode } from '../../shared/errors';
import type { Mode } from '../../shared/modes';
import type { Notes, NotesRecord, NotesState, NotesUpdateRequest } from '../../shared/notes';
import type { ProviderId } from '../../shared/providers';
import type { SessionSegment } from '../../shared/sessions';
import type { AIProvider } from '../ai/types';
import { noteLines } from '../prompts/notes-templates';
import type { NotesRepository } from '../storage/notes-repository';
import { generateDraft, generateNotes } from './notes-generator';

export interface NotesServiceDeps {
  repo: NotesRepository;
  /** The stored final lines of a session. Throws `not_found` when it does not exist. */
  segments: (sessionId: string) => readonly SessionSegment[];
  providers: Record<ProviderId, Pick<AIProvider, 'complete'>>;
  /** The provider and model of now: the last chat target, or the default. No automatic switch to another provider. */
  target: () => { provider: ProviderId; model: string };
  /** The selected mode of now, for the tone of the follow-up draft. */
  mode?: () => Mode | null;
  /** Input token budget of one request. Default 12,000. */
  budget?: number;
  /** A failing window must never stop a job: errors from these are swallowed. */
  emitState: (state: NotesState) => void;
  emitUpdated: (record: NotesRecord) => void;
  /** A job ended as failed. Codes only: never text. */
  onFailure?: (provider: ProviderId, code: ErrorCode) => void;
}

export interface NotesService {
  /** Starts the one summary job of the session and returns at once; progress arrives as state events. */
  generate(sessionId: string): NotesState;
  /** Starts the follow-up draft from the saved notes. */
  draft(sessionId: string): NotesState;
  /** Stops the running job of the session. Returns the idle state. */
  stop(sessionId: string): NotesState;
  get(sessionId: string): NotesRecord | null;
  /** The user's edits. Saved encrypted; sets `edited`. */
  update(request: NotesUpdateRequest): NotesRecord;
  /** Aborts the job of a session and forgets it without writing or emitting (the session is being deleted). */
  abandon(sessionId: string): void;
  /** The same for every job (history is being cleared, or the app is quitting). */
  abandonAll(): void;
}

interface Job {
  kind: 'notes' | 'draft';
  controller: AbortController;
  /** Set by `abandon`: nothing is written or emitted afterwards. */
  abandoned: boolean;
  stopped: boolean;
}

export function createNotesService(deps: NotesServiceDeps): NotesService {
  const jobs = new Map<string, Job>();

  const idle = (sessionId: string, kind: 'notes' | 'draft' = 'notes'): NotesState => ({
    sessionId,
    job: kind,
    status: 'idle',
    step: 0,
    steps: 0,
    errorCode: null,
  });
  const emitState = (state: NotesState): void => {
    try {
      deps.emitState(state);
    } catch {
      // A failing window must never stop a job.
    }
  };

  function launch(
    sessionId: string,
    kind: 'notes' | 'draft',
    provider: ProviderId,
    work: (signal: AbortSignal, progress: (step: number, steps: number) => void) => Promise<NotesRecord>,
  ): NotesState {
    if (jobs.has(sessionId)) throw new AppFailure('busy', 'Notes are already being written for this session.');
    const job: Job = { kind, controller: new AbortController(), abandoned: false, stopped: false };
    jobs.set(sessionId, job);
    const running = (step: number, steps: number): NotesState => ({
      sessionId,
      job: kind,
      status: 'running',
      step,
      steps,
      errorCode: null,
    });
    void (async () => {
      let end: NotesState = idle(sessionId, kind);
      try {
        const record = await work(job.controller.signal, (step, steps) => {
          if (!job.abandoned && !job.stopped) emitState(running(step, steps));
        });
        if (job.abandoned || job.stopped) return;
        try {
          deps.emitUpdated(record);
        } catch {
          // See above.
        }
      } catch (failure) {
        if (job.abandoned) return;
        if (job.stopped) {
          end = idle(sessionId, kind);
        } else {
          const code: ErrorCode = failure instanceof AppFailure ? failure.error.code : 'internal';
          if (code !== 'cancelled') deps.onFailure?.(provider, code);
          end = { ...idle(sessionId, kind), status: 'failed', errorCode: code === 'cancelled' ? 'unknown' : code };
        }
      } finally {
        if (jobs.get(sessionId) === job) jobs.delete(sessionId);
      }
      if (!job.abandoned && !job.stopped) emitState(end);
    })();
    const first = running(0, 0);
    emitState(first);
    return first;
  }

  return {
    generate(sessionId) {
      const lines = noteLines(deps.segments(sessionId));
      if (lines.length === 0) throw new AppFailure('invalid_request', 'There is nothing to summarise yet.');
      const target = deps.target();
      const ai = deps.providers[target.provider];
      return launch(sessionId, 'notes', target.provider, async (signal, progress) => {
        const generated = await generateNotes(
          {
            complete: (request, s) => ai.complete(request, s),
            model: target.model,
            ...(deps.budget ? { budget: deps.budget } : {}),
            onProgress: progress,
          },
          lines,
          signal,
        );
        if (signal.aborted) throw new AppFailure('cancelled', 'Stopped.');
        return deps.repo.save({
          sessionId,
          notes: generated.notes,
          promptVersion: generated.promptVersion,
          provider: target.provider,
          model: target.model,
        });
      });
    },

    draft(sessionId) {
      const current = deps.repo.get(sessionId);
      if (!current || current.notes === null)
        throw new AppFailure('not_found', 'There are no notes for that session yet.');
      const notes: Notes = current.notes;
      const target = deps.target();
      const ai = deps.providers[target.provider];
      return launch(sessionId, 'draft', target.provider, async (signal, progress) => {
        progress(0, 1);
        const text = await generateDraft(
          { complete: (request, s) => ai.complete(request, s), model: target.model },
          notes,
          deps.mode?.() ?? null,
          signal,
        );
        if (signal.aborted) throw new AppFailure('cancelled', 'Stopped.');
        return deps.repo.setDraft(sessionId, text);
      });
    },

    stop(sessionId) {
      const job = jobs.get(sessionId);
      if (!job) return idle(sessionId);
      job.stopped = true;
      job.controller.abort();
      jobs.delete(sessionId);
      const state = idle(sessionId, job.kind);
      emitState(state);
      return state;
    },

    get: (sessionId) => deps.repo.get(sessionId),
    update: (request) => deps.repo.update(request.sessionId, { notes: request.notes, draft: request.draft }),

    abandon(sessionId) {
      const job = jobs.get(sessionId);
      if (!job) return;
      job.abandoned = true;
      job.controller.abort();
      jobs.delete(sessionId);
    },
    abandonAll() {
      for (const id of [...jobs.keys()]) this.abandon(id);
    },
  };
}
