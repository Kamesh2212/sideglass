import type { ResolvedTheme } from '../shared/theme';
import type { Theme } from '../shared/settings';

/** The part of Electron's `nativeTheme` we use. */
export interface NativeThemeLike {
  themeSource: Theme;
  readonly shouldUseDarkColors: boolean;
  on(event: 'updated', listener: () => void): unknown;
}

export interface ThemeService {
  /** `dark` or `light`: the setting, or Windows when the setting is `system`. */
  resolved(): ResolvedTheme;
  /** Tests only: pretends Windows switched (`true` = dark). `null` goes back to the real one. */
  setSystemOverride(dark: boolean | null): void;
}

export function createThemeService(deps: {
  native: NativeThemeLike;
  theme: () => Theme;
  onSettingChange: (listener: (next: Theme, previous: Theme) => void) => void;
  emit: (theme: ResolvedTheme) => void;
}): ThemeService {
  const { native } = deps;
  let override: boolean | null = null;
  let last: ResolvedTheme | null = null;

  const resolved = (): ResolvedTheme => {
    const setting = deps.theme();
    if (setting !== 'system') return setting;
    return (override ?? native.shouldUseDarkColors) ? 'dark' : 'light';
  };
  const announce = () => {
    const now = resolved();
    if (now === last) return;
    last = now;
    deps.emit(now);
  };

  // The window's own colours (scroll bars, form controls) follow too.
  native.themeSource = deps.theme();
  last = resolved();
  native.on('updated', announce);
  deps.onSettingChange((next, previous) => {
    if (next === previous) return;
    native.themeSource = next;
    announce();
  });
  return {
    resolved,
    setSystemOverride(dark) {
      override = dark;
      announce();
    },
  };
}
