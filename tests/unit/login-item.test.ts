import { describe, expect, it, vi } from 'vitest';
import { startLoginItem } from '../../src/main/login-item';
import { createSettingsService } from '../../src/main/settings-service';
import { DEFAULT_SETTINGS, type Settings, type SettingsPatch } from '../../src/shared/settings';

function fakeSettings(initial: Partial<Settings> = {}) {
  let state: Settings = { ...DEFAULT_SETTINGS, ...initial };
  return createSettingsService({
    getAll: () => ({ ...state }),
    update: (patch: SettingsPatch) => (state = { ...state, ...patch } as Settings),
  } as never);
}

function setup(options: { isPackaged: boolean; openAtLogin?: boolean; initial?: Partial<Settings> }) {
  const settings = fakeSettings(options.initial);
  const api = {
    setLoginItemSettings: vi.fn(),
    getLoginItemSettings: vi.fn(() => ({ openAtLogin: options.openAtLogin ?? false })),
  };
  startLoginItem({ settings, api, isPackaged: options.isPackaged, execPath: 'C:\\app\\Sideglass.exe' });
  return { settings, api };
}

describe('start with Windows', () => {
  it('defaults to off', () => {
    expect(DEFAULT_SETTINGS.startWithWindows).toBe(false);
  });

  it('packaged: toggling calls the login item with the path and --hidden', () => {
    const { settings, api } = setup({ isPackaged: true });
    expect(api.setLoginItemSettings).not.toHaveBeenCalled();
    settings.update({ startWithWindows: true });
    expect(api.setLoginItemSettings).toHaveBeenLastCalledWith({
      openAtLogin: true,
      path: 'C:\\app\\Sideglass.exe',
      args: ['--hidden'],
    });
    settings.update({ startWithWindows: false });
    expect(api.setLoginItemSettings).toHaveBeenLastCalledWith(expect.objectContaining({ openAtLogin: false }));
  });

  it('unpackaged: never touches the login item', () => {
    const { settings, api } = setup({ isPackaged: false });
    settings.update({ startWithWindows: true });
    expect(api.setLoginItemSettings).not.toHaveBeenCalled();
    expect(api.getLoginItemSettings).not.toHaveBeenCalled();
  });

  it('packaged start: the stored value wins over the registry', () => {
    expect(setup({ isPackaged: true, openAtLogin: true }).api.setLoginItemSettings).toHaveBeenCalledWith(
      expect.objectContaining({ openAtLogin: false }),
    );
    expect(
      setup({ isPackaged: true, openAtLogin: false, initial: { startWithWindows: true } }).api.setLoginItemSettings,
    ).toHaveBeenCalledWith(expect.objectContaining({ openAtLogin: true }));
    expect(setup({ isPackaged: true, openAtLogin: false }).api.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it('resetting all settings turns the login item off', () => {
    const { settings, api } = setup({ isPackaged: true, openAtLogin: true, initial: { startWithWindows: true } });
    settings.update({ ...DEFAULT_SETTINGS });
    expect(api.setLoginItemSettings).toHaveBeenLastCalledWith(expect.objectContaining({ openAtLogin: false }));
  });
});
