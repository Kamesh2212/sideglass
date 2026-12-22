import { create } from 'zustand';
import type { AnswerResponse, RefineKind } from '../../shared/answers';

/** One shared empty list (see `NO_EVENTS`). */
export const NO_ANSWERS: readonly AnswerResponse[] = Object.freeze([]);

interface AnswersState {
  /** Responses by session id, oldest first. */
  responses: Record<string, AnswerResponse[]>;
  /** A failure of a start, refine or load that left no response to show it on. */
  error: string | null;
  /** Listens to the main process. Returns the stop function. */
  init(): () => void;
  /** Loads the stored responses of a session. */
  load(sessionId: string): Promise<void>;
  /** A detected question (`eventId`) or a typed one (`question`). */
  start(request: { sessionId: string; eventId?: string; question?: string; imageId?: string }): Promise<boolean>;
  refine(responseId: string, kind: RefineKind, text?: string): Promise<boolean>;
  stop(sessionId: string): Promise<void>;
}

/** Adds a response, or replaces the one with the same id. Keeps the order they were created in. */
export function upsertResponse(list: AnswerResponse[], response: AnswerResponse): AnswerResponse[] {
  const next = list.some((r) => r.id === response.id)
    ? list.map((r) => (r.id === response.id ? response : r))
    : [...list, response];
  return next.sort((a, b) => a.createdAt - b.createdAt);
}

/** Everything that belongs to a detected question: its answer and every refinement of it. */
export function threadOfEvent(list: readonly AnswerResponse[], eventId: string): AnswerResponse[] {
  return list.filter((r) => r.eventId === eventId);
}

/** The first answers of typed questions (the ones with no detected question and no parent). */
export function typedRoots(list: readonly AnswerResponse[]): AnswerResponse[] {
  return list.filter((r) => r.eventId === null && r.parentId === null);
}

/** A typed question's root and everything refined from it, directly or not. */
export function threadOfRoot(list: readonly AnswerResponse[], root: AnswerResponse): AnswerResponse[] {
  const ids = new Set([root.id]);
  const thread = [root];
  // `list` is oldest first, and a refinement is always newer than its parent.
  for (const r of list) {
    if (r.id !== root.id && r.parentId !== null && ids.has(r.parentId)) {
      ids.add(r.id);
      thread.push(r);
    }
  }
  return thread;
}

export function isStreaming(r: AnswerResponse): boolean {
  return r.status === 'streaming';
}

/** The text of a response that can be copied, or null. */
export function copyableText(r: AnswerResponse): string | null {
  return r.content && r.content.trim() !== '' ? r.content : null;
}

export const useAnswersStore = create<AnswersState>((set, get) => ({
  responses: {},
  error: null,
  init() {
    const put = (response: AnswerResponse) =>
      set((s) => ({
        responses: {
          ...s.responses,
          [response.sessionId]: upsertResponse(s.responses[response.sessionId] ?? [], response),
        },
      }));
    const stopStarted = window.sideglass.answers.onStarted(put);
    const stopFinished = window.sideglass.answers.onFinished(put);
    const stopDelta = window.sideglass.answers.onDelta((event) => {
      const list = get().responses[event.sessionId] ?? [];
      const current = list.find((r) => r.id === event.responseId);
      if (current && (current.content ?? '').length === event.offset) {
        put({ ...current, content: (current.content ?? '') + event.text });
        return;
      }
      // A delta was missed (or the response is not here yet): ask for the stored state.
      void get().load(event.sessionId);
    });
    return () => {
      stopStarted();
      stopFinished();
      stopDelta();
    };
  },
  async load(sessionId) {
    const result = await window.sideglass.answers.list(sessionId);
    if (!result.ok) {
      // A locked history is shown by its own notice; nothing here.
      set({ error: result.error.code === 'history_locked' ? null : result.error.message });
      return;
    }
    set((s) => ({ responses: { ...s.responses, [sessionId]: result.value }, error: null }));
  },
  async start(request) {
    const result = await window.sideglass.answers.start(request);
    if (!result.ok) {
      set({ error: result.error.message });
      return false;
    }
    set((s) => ({
      responses: {
        ...s.responses,
        [result.value.sessionId]: upsertResponse(s.responses[result.value.sessionId] ?? [], result.value),
      },
      error: null,
    }));
    return true;
  },
  async refine(responseId, kind, text) {
    const result = await window.sideglass.answers.refine({ responseId, kind, ...(text !== undefined ? { text } : {}) });
    if (!result.ok) {
      set({ error: result.error.message });
      return false;
    }
    set((s) => ({
      responses: {
        ...s.responses,
        [result.value.sessionId]: upsertResponse(s.responses[result.value.sessionId] ?? [], result.value),
      },
      error: null,
    }));
    return true;
  },
  async stop(sessionId) {
    const result = await window.sideglass.answers.stop(sessionId);
    if (!result.ok) {
      set({ error: result.error.message });
      return;
    }
    const stopped = result.value;
    if (stopped) {
      set((s) => ({
        responses: { ...s.responses, [sessionId]: upsertResponse(s.responses[sessionId] ?? [], stopped) },
      }));
    }
  },
}));

export interface AnswerActions {
  stop: boolean;
  copy: boolean;
  regenerate: boolean;
  rewrite: boolean;
  followUp: boolean;
}

/** What the card offers for a response. `readOnly` (a saved session) keeps Copy only. */
export function actionsFor(r: AnswerResponse, readOnly: boolean): AnswerActions {
  const hasText = copyableText(r) !== null;
  const settled = !isStreaming(r);
  const usable = !r.unreadable && r.question !== null;
  return {
    stop: !readOnly && isStreaming(r),
    copy: hasText,
    regenerate: !readOnly && settled && usable,
    rewrite: !readOnly && settled && usable && hasText,
    followUp: !readOnly && settled && usable && hasText && r.status !== 'failed',
  };
}
