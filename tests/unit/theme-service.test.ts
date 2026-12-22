import { describe, expect, it } from 'vitest';
import { createThemeService, type NativeThemeLike } from '../../src/main/theme-service';
import type { Theme } from '../../src/shared/settings';

function setup(initial: Theme, osDark: boolean) {
  const state = { setting: initial, osDark };
  const listeners: (() => void)[] = [];
  const changes: ((n: Theme, p: Theme) => void)[] = [];
  const emitted: string[] = [];
  const native: NativeThemeLike = {
    themeSource: 'system',
    get shouldUseDarkColors() {
      return native.themeSource === 'system' ? state.osDark : native.themeSource === 'dark';
    },
    on: (_e, l) => listeners.push(l),
  };
  const service = createThemeService({
    native,
    theme: () => state.setting,
    onSettingChange: (l) => changes.push(l),
    emit: (t) => emitted.push(t),
  });
  return {
    service,
    emitted,
    native,
    setSetting(next: Theme) {
      const previous = state.setting;
      state.setting = next;
      changes.forEach((l) => l(next, previous));
    },
    windowsSwitches(dark: boolean) {
      state.osDark = dark;
      listeners.forEach((l) => l());
    },
  };
}

describe('theme service (AC4)', () => {
  it('resolves system, dark and light', () => {
    expect(setup('system', true).service.resolved()).toBe('dark');
    expect(setup('system', false).service.resolved()).toBe('light');
    expect(setup('dark', false).service.resolved()).toBe('dark');
    expect(setup('light', true).service.resolved()).toBe('light');
  });
  it('follows Windows only while the setting is system', () => {
    const t = setup('system', false);
    t.windowsSwitches(true);
    expect(t.emitted).toEqual(['dark']);
    t.setSetting('light');
    expect(t.emitted).toEqual(['dark', 'light']);
    expect(t.native.themeSource).toBe('light');
    t.windowsSwitches(false);
    expect(t.emitted).toEqual(['dark', 'light']);
  });
  it('the test override stands in for Windows and can be released', () => {
    const t = setup('system', false);
    t.service.setSystemOverride(true);
    expect(t.service.resolved()).toBe('dark');
    t.service.setSystemOverride(null);
    expect(t.service.resolved()).toBe('light');
    expect(t.emitted).toEqual(['dark', 'light']);
  });
});
