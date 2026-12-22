import { create } from 'zustand';
import type { ResolvedTheme } from '../../shared/theme';

interface ThemeState {
  resolved: ResolvedTheme;
  init(): () => void;
}

/** The `dark` class on the root element is what Tailwind's `dark:` variants look at. */
function apply(theme: ResolvedTheme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.dataset.theme = theme;
}

export const useThemeStore = create<ThemeState>((set) => ({
  resolved: 'light',
  init() {
    const api = window.sideglass.theme;
    const update = (theme: ResolvedTheme) => {
      set({ resolved: theme });
      apply(theme);
    };
    const stop = api.onChanged(update);
    let active = true;
    void api.get().then((result) => {
      if (active && result.ok) update(result.value);
    });
    return () => {
      active = false;
      stop();
    };
  },
}));
