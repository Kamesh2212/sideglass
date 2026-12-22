import { create } from 'zustand';
import type { Conversation, ExportFormat } from '../../shared/conversations';
import { useChatStore } from './chat-store';

interface ConversationsState {
  items: Conversation[];
  loaded: boolean;
  /** `history_locked` is not an error here: the view shows `HistoryNotice` instead. */
  locked: boolean;
  error: string | null;
  /** Loads the list and reloads it whenever the main process says it changed. Returns the stop function. */
  init(): () => void;
  load(): Promise<void>;
  /** Resolves with an error message, or null. */
  rename(id: string, title: string): Promise<string | null>;
  remove(id: string): Promise<string | null>;
  /** Resolves with an error message, or null (also when the user cancelled the save dialog). */
  exportTo(id: string, format: ExportFormat): Promise<string | null>;
}

export const useConversationsStore = create<ConversationsState>((set, get) => ({
  items: [],
  loaded: false,
  locked: false,
  error: null,
  init() {
    const stop = window.sideglass.conversations.onChanged(() => void get().load());
    void get().load();
    return stop;
  },
  async load() {
    const result = await window.sideglass.conversations.list();
    if (!result.ok) {
      set({ items: [], loaded: true, locked: result.error.code === 'history_locked', error: result.error.message });
      if (result.error.code === 'history_locked') set({ error: null });
      return;
    }
    set({ items: result.value, loaded: true, locked: false, error: null });
    // The open conversation may be gone (deleted, or all data cleared): leave an empty new chat.
    const open = useChatStore.getState().conversation;
    if (open && !result.value.some((c) => c.id === open.id)) useChatStore.getState().newChat();
  },
  async rename(id, title) {
    const result = await window.sideglass.conversations.rename(id, title);
    if (!result.ok) return result.error.message;
    const chat = useChatStore.getState();
    if (chat.conversation?.id === id) chat.setConversation(result.value);
    return null;
  },
  async remove(id) {
    const result = await window.sideglass.conversations.delete(id);
    return result.ok ? null : result.error.message;
  },
  async exportTo(id, format) {
    const result = await window.sideglass.conversations.export(id, format);
    return result.ok ? null : result.error.message;
  },
}));
