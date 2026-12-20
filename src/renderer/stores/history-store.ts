import { create } from 'zustand';
import type { Result } from '../../shared/errors';
import type { HistoryState } from '../../shared/history';

interface HistoryStoreState {
  state: HistoryState | null;
  /** Failure to ask the main process, not a locked history. */
  error: string | null;
  busy: boolean;
  /** Loads the state and starts listening. Returns the function that stops listening. */
  init(): () => void;
  /** Asks again (the main process looks at the key again while locked). */
  retry(): Promise<void>;
  /** Deletes every unreadable conversation and makes a new key. Resolves with an error message, or null. */
  clear(): Promise<string | null>;
}

export const useHistoryStore = create<HistoryStoreState>((set) => {
  const apply = (result: Result<HistoryState>): string | null => {
    if (!result.ok) return result.error.message;
    set({ state: result.value, error: null });
    return null;
  };
  return {
    state: null,
    error: null,
    busy: false,
    init() {
      const api = window.sideglass.history;
      const stop = api.onChanged((state) => set({ state, error: null }));
      let active = true;
      void api.status().then((result) => {
        if (!active) return;
        const message = apply(result);
        if (message) set({ error: message });
      });
      return () => {
        active = false;
        stop();
      };
    },
    async retry() {
      set({ busy: true });
      const message = apply(await window.sideglass.history.status());
      set(message ? { busy: false, error: message } : { busy: false });
    },
    async clear() {
      set({ busy: true });
      const message = apply(await window.sideglass.history.clear());
      set({ busy: false });
      return message;
    },
  };
});
