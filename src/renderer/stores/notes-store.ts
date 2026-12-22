import { create } from 'zustand';
import { errorText } from '../../shared/chat';
import type { Notes, NotesRecord, NotesState } from '../../shared/notes';

interface NotesStoreState {
  /** Saved notes by session id. `null`: loaded and none. Missing: not loaded yet. */
  records: Record<string, NotesRecord | null>;
  /** The state of the job of each session, as last announced. */
  states: Record<string, NotesState>;
  /** A call that failed before a job started (nothing to summarise, history locked, ...), by session id. */
  errors: Record<string, string>;
  /** Listens to the main process. Returns the stop function. */
  init(): () => void;
  load(sessionId: string): Promise<void>;
  generate(sessionId: string): Promise<boolean>;
  draft(sessionId: string): Promise<boolean>;
  stop(sessionId: string): Promise<void>;
  /** Saves the user's edits of the notes and/or the draft. */
  update(sessionId: string, patch: { notes?: Notes; draft?: string | null }): Promise<boolean>;
}

/** The text for a failed job: fixed per code, never a provider's own message. */
export function jobErrorText(state: NotesState | undefined): string | null {
  return state && state.status === 'failed' && state.errorCode ? errorText(state.errorCode, null) : null;
}

export const useNotesStore = create<NotesStoreState>((set) => ({
  records: {},
  states: {},
  errors: {},
  init() {
    const stopState = window.sideglass.notes.onState((state) =>
      set((s) => ({ states: { ...s.states, [state.sessionId]: state } })),
    );
    const stopUpdated = window.sideglass.notes.onUpdated((record) =>
      set((s) => ({ records: { ...s.records, [record.sessionId]: record } })),
    );
    return () => {
      stopState();
      stopUpdated();
    };
  },
  async load(sessionId) {
    const result = await window.sideglass.notes.get(sessionId);
    if (!result.ok) {
      // A locked history is shown by its own notice.
      if (result.error.code !== 'history_locked') {
        set((s) => ({ errors: { ...s.errors, [sessionId]: result.error.message } }));
      }
      return;
    }
    set((s) => ({ records: { ...s.records, [sessionId]: result.value } }));
  },
  async generate(sessionId) {
    set((s) => ({ errors: { ...s.errors, [sessionId]: '' } }));
    const result = await window.sideglass.notes.generate(sessionId);
    if (!result.ok) {
      set((s) => ({ errors: { ...s.errors, [sessionId]: result.error.message } }));
      return false;
    }
    const state = result.value;
    // The job may already have ended and announced itself; do not step back to running.
    set((s) => (s.states[sessionId]?.status === 'idle' ? s : { states: { ...s.states, [sessionId]: state } }));
    return true;
  },
  async draft(sessionId) {
    set((s) => ({ errors: { ...s.errors, [sessionId]: '' } }));
    const result = await window.sideglass.notes.draft(sessionId);
    if (!result.ok) {
      set((s) => ({ errors: { ...s.errors, [sessionId]: result.error.message } }));
      return false;
    }
    const state = result.value;
    set((s) => (s.states[sessionId]?.status === 'idle' ? s : { states: { ...s.states, [sessionId]: state } }));
    return true;
  },
  async stop(sessionId) {
    const result = await window.sideglass.notes.stop(sessionId);
    if (result.ok) set((s) => ({ states: { ...s.states, [sessionId]: result.value } }));
  },
  async update(sessionId, patch) {
    const result = await window.sideglass.notes.update({ sessionId, ...patch });
    if (!result.ok) {
      set((s) => ({ errors: { ...s.errors, [sessionId]: result.error.message } }));
      return false;
    }
    set((s) => ({ records: { ...s.records, [sessionId]: result.value }, errors: { ...s.errors, [sessionId]: '' } }));
    return true;
  },
}));
