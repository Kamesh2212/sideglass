import { create } from 'zustand';

/** The item a search result points at: the page scrolls to it and flashes it once it is on screen. */
interface JumpState {
  /** The `data-item-id` of the element to show, and `notes` for the Notes tab of a session. */
  target: { id: string; notes: boolean; tick: number } | null;
  jumpTo(id: string, notes?: boolean): void;
  clear(): void;
}

let tick = 0;
export const useJumpStore = create<JumpState>((set) => ({
  target: null,
  jumpTo: (id, notes = false) => set({ target: { id, notes, tick: ++tick } }),
  clear: () => set({ target: null }),
}));
