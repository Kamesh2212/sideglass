import { describe, expect, it, vi } from 'vitest';
import { loginItemLaunch, startLoginItem } from '../../src/main/login-item';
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

describe('start with Windows under Squirrel (issue 24 AC3)', () => {
  const EXEC = 'C:\\Users\\me\\AppData\\Local\\sideglass\\app-0.2.0\\Sideglass.exe';
  const UPDATE = 'C:\\Users\\me\\AppData\\Local\\sideglass\\Update.exe';
  const STABLE = {
    path: UPDATE,
    args: ['--processStart', 'Sideglass.exe', '--process-start-args', '--hidden'],
  };
  const OLD = { path: EXEC, args: ['--hidden'] };

  /** A registry that holds at most one entry, and answers `getLoginItemSettings` by comparing with it. */
  function registry(entry: { path: string; args: string[] } | null) {
    let current = entry;
    const api = {
      setLoginItemSettings: vi.fn((o: { openAtLogin: boolean; path: string; args: string[] }) => {
        current = o.openAtLogin ? { path: o.path, args: o.args } : null;
      }),
      getLoginItemSettings: vi.fn((o?: { path: string; args: string[] }) => ({
        openAtLogin:
          current !== null && o !== undefined && current.path === o.path && current.args.join(' ') === o.args.join(' '),
      })),
    };
    return { api, entry: () => current };
  }
  function start(reg: ReturnType<typeof registry>, wanted: boolean, updateExe: string | null = UPDATE) {
    const settings = fakeSettings({ startWithWindows: wanted });
    startLoginItem({ settings, api: reg.api, isPackaged: true, execPath: EXEC, updateExe });
    return settings;
  }

  it('builds the stable Update.exe arguments, and the plain ones outside Squirrel', () => {
    expect(loginItemLaunch(EXEC, UPDATE)).toEqual(STABLE);
    expect(loginItemLaunch(EXEC, null)).toEqual(OLD);
    expect(loginItemLaunch(EXEC, undefined)).toEqual(OLD);
  });

  it('turning it on writes the Update.exe entry; turning it off clears it', () => {
    const reg = registry(null);
    const settings = start(reg, false);
    settings.update({ startWithWindows: true });
    expect(reg.entry()).toEqual(STABLE);
    settings.update({ startWithWindows: false });
    expect(reg.entry()).toBeNull();
  });

  it('migrates an entry of the old kind to Update.exe when the setting is on', () => {
    const reg = registry(OLD);
    start(reg, true);
    expect(reg.entry()).toEqual(STABLE);
  });

  it('removes an entry of the old kind when the setting is off (the stored value wins)', () => {
    const reg = registry(OLD);
    start(reg, false);
    expect(reg.entry()).toBeNull();
  });

  it('leaves a correct stable entry alone and writes it when missing', () => {
    const ok = registry(STABLE);
    start(ok, true);
    expect(ok.api.setLoginItemSettings).not.toHaveBeenCalled();
    const missing = registry(null);
    start(missing, true);
    expect(missing.entry()).toEqual(STABLE);
  });

  it('a copy not installed by Squirrel keeps pointing at its own executable', () => {
    const reg = registry(null);
    start(reg, true, null);
    expect(reg.entry()).toEqual(OLD);
  });
});
