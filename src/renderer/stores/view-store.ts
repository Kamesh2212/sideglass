import { create } from 'zustand';

export type View = 'home' | 'settings' | 'conversations' | 'listening' | 'session';

interface ViewState {
  view: View;
  show(view: View): void;
}

export const useViewStore = create<ViewState>((set) => ({
  view: 'home',
  show: (view) => set({ view }),
}));
