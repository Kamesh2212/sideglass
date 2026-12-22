import { create } from 'zustand';
import { MIN_QUERY_LENGTH, type SearchResult } from '../../shared/search';

export const SEARCH_DEBOUNCE_MS = 250;

type Status = 'idle' | 'loading' | 'ready' | 'locked' | 'error';

interface SearchState {
  query: string;
  results: SearchResult[];
  status: Status;
  message: string | null;
  /** Rises when something asks for the search field to take the keyboard (Ctrl+K). */
  focusTick: number;
  setQuery(text: string): void;
  requestFocus(): void;
  clear(): void;
}

export const useSearchStore = create<SearchState>((set, get) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let seq = 0;

  const run = async (text: string, mine: number) => {
    const result = await window.sideglass.search.query({ text });
    if (mine !== seq || get().query.trim() !== text) return; // a newer query took over
    if (result.ok) set({ results: result.value, status: 'ready', message: null });
    else if (result.error.code === 'history_locked')
      set({ results: [], status: 'locked', message: result.error.message });
    else set({ results: [], status: 'error', message: result.error.message });
  };

  return {
    query: '',
    results: [],
    status: 'idle',
    message: null,
    focusTick: 0,
    setQuery(raw) {
      if (timer) clearTimeout(timer);
      const mine = ++seq;
      const text = raw.trim();
      if (text.length < MIN_QUERY_LENGTH) {
        set({ query: raw, results: [], status: 'idle', message: null });
        return;
      }
      set({ query: raw, status: 'loading' });
      timer = setTimeout(() => void run(text, mine), SEARCH_DEBOUNCE_MS);
    },
    requestFocus: () => set((s) => ({ focusTick: s.focusTick + 1 })),
    clear() {
      get().setQuery('');
    },
  };
});
