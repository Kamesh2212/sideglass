import { create } from 'zustand';
import type { CaptureStatus } from '../../shared/capture';
import type { AppInfo, ShortcutStatus } from '../../shared/ipc';
import type { Settings } from '../../shared/settings';

interface SettingsState {
  settings: Settings | null;
  info: AppInfo | null;
  shortcut: ShortcutStatus | null;
  /** Failure to load or save a setting. */
  error: string | null;
  /** The reason the last shortcut change was refused. Shown next to the shortcut control. */
  shortcutError: string | null;
  ready: boolean;
  capture: CaptureStatus | null;
  /** The reason the last capture change or test failed. Shown in the Screen capture section. */
  captureError: string | null;
  testing: boolean;
  /** Loads everything and starts listening. Returns the function that stops listening. */
  init(): () => void;
  setAlwaysOnTop(on: boolean): Promise<void>;
  setStartWithWindows(on: boolean): Promise<void>;
  setOpacity(percent: number): Promise<void>;
  setCompactMode(on: boolean): Promise<void>;
  changeShortcut(accelerator: string): Promise<boolean>;
  setShortcutError(message: string | null): void;
  /** Reads the state back from the window again. */
  refreshCapture(): Promise<void>;
  setCaptureProtection(on: boolean): Promise<void>;
  runSelfTest(): Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  settings: null,
  info: null,
  shortcut: null,
  error: null,
  shortcutError: null,
  ready: false,
  capture: null,
  captureError: null,
  testing: false,

  init() {
    const api = window.sideglass;
    const stops = [
      api.settings.onChanged((settings) => set({ settings })),
      api.shortcut.onStatus((shortcut) => set({ shortcut })),
      api.capture.onStatus((capture) => set({ capture })),
      api.window.onShown(() => void useSettingsStore.getState().refreshCapture()),
    ];
    void useSettingsStore.getState().refreshCapture();
    let active = true;
    void Promise.all([api.settings.get(), api.app.info(), api.shortcut.getStatus()]).then(
      ([settings, info, shortcut]) => {
        if (!active) return;
        if (!settings.ok || !info.ok || !shortcut.ok) {
          const failed = [settings, info, shortcut].find((r) => !r.ok);
          set({ error: failed && !failed.ok ? failed.error.message : 'Something went wrong.', ready: true });
          return;
        }
        set({ settings: settings.value, info: info.value, shortcut: shortcut.value, ready: true });
      },
    );
    return () => {
      active = false;
      for (const stop of stops) stop();
    };
  },

  async setAlwaysOnTop(on) {
    const result = await window.sideglass.settings.update({ alwaysOnTop: on });
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async setStartWithWindows(on) {
    const result = await window.sideglass.settings.update({ startWithWindows: on });
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async setOpacity(percent) {
    const result = await window.sideglass.settings.update({ opacity: percent });
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async setCompactMode(on) {
    const result = await window.sideglass.settings.update({ compactMode: on });
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async changeShortcut(accelerator) {
    const result = await window.sideglass.shortcut.change(accelerator);
    if (result.ok) {
      set({ shortcut: result.value, shortcutError: null });
      return true;
    }
    set({ shortcutError: result.error.message });
    return false;
  },

  setShortcutError: (shortcutError) => set({ shortcutError }),

  async refreshCapture() {
    const result = await window.sideglass.capture.getStatus();
    if (result.ok) set({ capture: result.value });
    else set({ captureError: result.error.message });
  },

  async setCaptureProtection(on) {
    const result = await window.sideglass.capture.setEnabled(on);
    if (result.ok) set({ capture: result.value, captureError: null });
    else set({ captureError: result.error.message });
  },

  async runSelfTest() {
    set({ testing: true, captureError: null });
    const result = await window.sideglass.capture.selfTest();
    if (result.ok) set({ capture: result.value, testing: false });
    else set({ captureError: result.error.message, testing: false });
  },
}));
