import { create } from 'zustand';
import type { ErrorCode } from '../../shared/errors';
import {
  IDLE_RUNTIME,
  type SessionPartial,
  type SessionRuntime,
  type SessionSegmentEvent,
} from '../../shared/sessions';

export interface ListenFailure {
  code: ErrorCode;
  message: string;
}

/** A final line of the live transcript. */
export type LiveSegment = Omit<SessionSegmentEvent, 'liveId'>;

interface SessionsState {
  runtime: SessionRuntime;
  /** Final lines of the session shown in the panel, in order. */
  segments: LiveSegment[];
  /** The lines being spoken now, by their id. */
  partials: Record<string, SessionPartial>;
  /** Why the last start (or action) was refused. Cleared by the next try or by `dismissFailure`. */
  failure: ListenFailure | null;
  /** Loads the current state and starts listening to the main process. Returns the stop function. */
  init(): () => void;
  start(): Promise<boolean>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  dismissFailure(): void;
}

/** True while the banner must show: capture is open or about to open or close. */
export function isSessionActive(runtime: SessionRuntime): boolean {
  return (
    runtime.state === 'starting' ||
    runtime.state === 'listening' ||
    runtime.state === 'paused' ||
    runtime.state === 'stopping'
  );
}

export const useSessionsStore = create<SessionsState>((set, get) => {
  /** A new session clears the panel; the same session keeps its lines. */
  const applyRuntime = (runtime: SessionRuntime) => {
    const previous = get().runtime.session?.id ?? null;
    const next = runtime.session?.id ?? null;
    set(next !== previous ? { runtime, segments: [], partials: {} } : { runtime });
  };

  const act = async (
    call: () => Promise<{ ok: true; value: SessionRuntime } | { ok: false; error: ListenFailure }>,
  ) => {
    const result = await call();
    if (result.ok) {
      applyRuntime(result.value);
      set({ failure: null });
      return true;
    }
    set({ failure: { code: result.error.code, message: result.error.message } });
    return false;
  };

  return {
    runtime: IDLE_RUNTIME,
    segments: [],
    partials: {},
    failure: null,
    init() {
      const api = window.sideglass.sessions;
      const stops = [
        api.onState(applyRuntime),
        api.onSegment((event) => {
          const { liveId, ...segment } = event;
          set((s) => {
            if (s.runtime.session?.id !== segment.sessionId) return s;
            const partials = { ...s.partials };
            delete partials[liveId];
            if (s.segments.some((x) => x.id === segment.id)) return { partials };
            return { segments: [...s.segments, segment].sort((a, b) => a.seq - b.seq), partials };
          });
        }),
        api.onPartial((partial) => {
          set((s) => {
            if (s.runtime.session?.id !== partial.sessionId) return s;
            const partials = { ...s.partials };
            if (partial.text.trim() === '') delete partials[partial.id];
            else partials[partial.id] = partial;
            return { partials };
          });
        }),
      ];
      void api.active().then((result) => {
        if (result.ok) applyRuntime(result.value);
      });
      return () => stops.forEach((stop) => stop());
    },
    start: () => {
      set({ failure: null });
      return act(() => window.sideglass.sessions.start());
    },
    async pause() {
      await act(() => window.sideglass.sessions.pause());
    },
    async resume() {
      await act(() => window.sideglass.sessions.resume());
    },
    async stop() {
      await act(() => window.sideglass.sessions.stop());
    },
    dismissFailure: () => set({ failure: null }),
  };
});
