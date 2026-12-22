import { create } from 'zustand';
import type { ExportFormat } from '../../shared/conversations';
import type { Session, SessionWithSegments } from '../../shared/sessions';

interface SessionHistoryState {
  items: Session[];
  loaded: boolean;
  /** `history_locked` is not an error here: the view shows `HistoryNotice` instead. */
  locked: boolean;
  error: string | null;
  /** The saved session open for reading, if any. */
  opened: SessionWithSegments | null;
  /** Loads the list and reloads it whenever the main process says it changed. Returns the stop function. */
  init(): () => void;
  load(): Promise<void>;
  /** Resolves with an error message, or null. */
  rename(id: string, title: string): Promise<string | null>;
  remove(id: string): Promise<string | null>;
  exportTo(id: string, format: ExportFormat): Promise<string | null>;
  open(id: string): Promise<string | null>;
  close(): void;
}

export const useSessionHistoryStore = create<SessionHistoryState>((set, get) => ({
  items: [],
  loaded: false,
  locked: false,
  error: null,
  opened: null,
  init() {
    const api = window.sideglass;
    const stops = [api.conversations.onChanged(() => void get().load())];
    // A session that started, ended or failed changes the list.
    let last = '';
    stops.push(
      api.sessions.onState((runtime) => {
        const key = `${runtime.session?.id ?? ''}:${runtime.state}`;
        if (key === last) return;
        last = key;
        void get().load();
      }),
    );
    void get().load();
    return () => stops.forEach((stop) => stop());
  },
  async load() {
    const result = await window.sideglass.sessions.list();
    if (!result.ok) {
      const locked = result.error.code === 'history_locked';
      set({ items: [], loaded: true, locked, error: locked ? null : result.error.message });
      return;
    }
    const open = get().opened;
    set({
      items: result.value,
      loaded: true,
      locked: false,
      error: null,
      // The open session may be gone (deleted, or all data cleared).
      opened: open && result.value.some((s) => s.id === open.session.id) ? open : null,
    });
  },
  async rename(id, title) {
    const result = await window.sideglass.sessions.rename(id, title);
    if (!result.ok) return result.error.message;
    const open = get().opened;
    if (open?.session.id === id) set({ opened: { ...open, session: result.value } });
    return null;
  },
  async remove(id) {
    const result = await window.sideglass.sessions.delete(id);
    return result.ok ? null : result.error.message;
  },
  async exportTo(id, format) {
    const result = await window.sideglass.sessions.export(id, format);
    return result.ok ? null : result.error.message;
  },
  async open(id) {
    const result = await window.sideglass.sessions.get(id);
    if (!result.ok) return result.error.message;
    set({ opened: result.value });
    return null;
  },
  close: () => set({ opened: null }),
}));
