import { create } from 'zustand';
import type { Result } from '../../shared/errors';
import type { KnowledgeItem, KnowledgePreview } from '../../shared/knowledge';

interface KnowledgeState {
  items: KnowledgeItem[];
  loaded: boolean;
  /** The text of the last failed action, or of a list that cannot be read (for example a locked history). */
  error: string | null;
  /** The file dialog is open, or the files are being read. */
  busy: boolean;
  /** Loads the list and reloads it on `knowledge:changed`. Returns the stop function. */
  init(): () => void;
  reload(): Promise<void>;
  /** Each returns the error text, or null when it worked. `add` also returns null when the dialog was cancelled. */
  add(): Promise<string | null>;
  addNote(title: string, text: string): Promise<string | null>;
  updateNote(id: string, title: string, text: string): Promise<string | null>;
  rename(id: string, title: string): Promise<string | null>;
  remove(id: string): Promise<string | null>;
  preview(id: string): Promise<Result<KnowledgePreview>>;
}

export const useKnowledgeStore = create<KnowledgeState>((set, get) => {
  const run = async <T>(work: () => Promise<Result<T>>): Promise<string | null> => {
    const result = await work();
    if (!result.ok) {
      set({ error: result.error.message });
      return result.error.message;
    }
    set({ error: null });
    await get().reload();
    return null;
  };
  return {
    items: [],
    loaded: false,
    error: null,
    busy: false,
    init() {
      void get().reload();
      return window.sideglass.knowledge.onChanged(() => void get().reload());
    },
    async reload() {
      const result = await window.sideglass.knowledge.list();
      if (result.ok) set({ items: result.value, loaded: true, error: null });
      // A locked history leaves the old list in place only if there never was one: attribution then names no documents.
      else set({ items: [], loaded: true, error: result.error.message });
    },
    async add() {
      set({ busy: true });
      const message = await run(() => window.sideglass.knowledge.add());
      set({ busy: false });
      return message;
    },
    addNote: (title, text) => run(() => window.sideglass.knowledge.addNote({ title, text })),
    updateNote: (id, title, text) => run(() => window.sideglass.knowledge.updateNote({ id, title, text })),
    rename: (id, title) => run(() => window.sideglass.knowledge.rename(id, title)),
    remove: (id) => run(() => window.sideglass.knowledge.delete(id)),
    preview: (id) => window.sideglass.knowledge.preview(id),
  };
});
