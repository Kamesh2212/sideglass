import { create } from 'zustand';
import type { DetectedEvent } from '../../shared/detection';

/** One shared empty list: a selector that returns a new `[]` every time would make React re-render forever. */
export const NO_EVENTS: readonly DetectedEvent[] = Object.freeze([]);

interface DetectionState {
  /** Detected events by session id, in the order they were stored. */
  events: Record<string, DetectedEvent[]>;
  error: string | null;
  /** Listens to the main process. Returns the stop function. */
  init(): () => void;
  /** Loads the stored events of a session (a live one that was reopened, or a saved one). */
  load(sessionId: string): Promise<void>;
  dismiss(id: string): Promise<void>;
}

/** Adds an event, or replaces the one with the same id. */
export function upsertEvent(list: DetectedEvent[], event: DetectedEvent): DetectedEvent[] {
  const next = list.some((e) => e.id === event.id)
    ? list.map((e) => (e.id === event.id ? event : e))
    : [...list, event];
  return next.sort((a, b) => a.seqStart - b.seqStart || a.createdAt - b.createdAt);
}

export const useDetectionStore = create<DetectionState>((set) => ({
  events: {},
  error: null,
  init() {
    return window.sideglass.detection.onEvent((event) =>
      set((s) => ({ events: { ...s.events, [event.sessionId]: upsertEvent(s.events[event.sessionId] ?? [], event) } })),
    );
  },
  async load(sessionId) {
    const result = await window.sideglass.detection.list(sessionId);
    if (!result.ok) {
      // A locked history is shown by its own notice; nothing here.
      set({ error: result.error.code === 'history_locked' ? null : result.error.message });
      return;
    }
    set((s) => ({ events: { ...s.events, [sessionId]: result.value }, error: null }));
  },
  async dismiss(id) {
    const result = await window.sideglass.detection.dismiss(id);
    if (!result.ok) {
      set({ error: result.error.message });
      return;
    }
    const event = result.value;
    set((s) => ({
      events: { ...s.events, [event.sessionId]: upsertEvent(s.events[event.sessionId] ?? [], event) },
      error: null,
    }));
  },
}));
