import { create } from 'zustand';
import type { CaptureStatus } from '../../shared/capture';
import type { AppInfo, ShortcutStatuses } from '../../shared/ipc';
import type { ShortcutName } from '../../shared/shortcut';
import type { RendererSettingsPatch, Settings, Theme } from '../../shared/settings';

interface SettingsState {
  settings: Settings | null;
  info: AppInfo | null;
  shortcuts: ShortcutStatuses | null;
  /** Failure to load or save a setting. */
  error: string | null;
  /** The reason the last shortcut change was refused, and which shortcut it was for. Shown next to that control. */
  shortcutError: { name: ShortcutName; message: string } | null;
  ready: boolean;
  /** Mouse clicks pass through the window. Not a setting: main keeps it and it is off at every start. */
  clickThrough: boolean;
  /** Compact mode: the window is only a bar right now. Main decides; the page asks with `setExpanded`. */
  collapsed: boolean;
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
  setTheme(theme: Theme): Promise<void>;
  setCrashReports(on: boolean): Promise<void>;
  /** The Listening section: sources, microphone, retention. */
  updateListening(
    patch: Pick<
      RendererSettingsPatch,
      'listenMicrophone' | 'listenSystemAudio' | 'microphoneDeviceId' | 'transcriptRetentionDays'
    >,
  ): Promise<void>;
  /** The Detection section: on/off, types, minimum confidence, model. */
  updateDetection(
    patch: Pick<
      RendererSettingsPatch,
      | 'detectionEnabled'
      | 'detectionTypes'
      | 'detectionMinConfidence'
      | 'detectionModel'
      | 'autoAnswer'
      | 'contextSeconds'
      | 'summarizeOnStop'
    >,
  ): Promise<void>;
  /** Screen context (issue 18): screenshots and image upload. */
  setScreenContext(on: boolean): Promise<void>;
  /** The mode (issue 17) that shapes the next answer and chat message. */
  selectMode(id: string): Promise<void>;
  changeShortcut(name: ShortcutName, accelerator: string): Promise<boolean>;
  setShortcutError(error: { name: ShortcutName; message: string } | null): void;
  /** Reads the state back from the window again. */
  refreshCapture(): Promise<void>;
  setCaptureProtection(on: boolean): Promise<void>;
  runSelfTest(): Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  settings: null,
  info: null,
  shortcuts: null,
  error: null,
  shortcutError: null,
  ready: false,
  clickThrough: false,
  collapsed: false,
  capture: null,
  captureError: null,
  testing: false,

  init() {
    const api = window.sideglass;
    const stops = [
      api.settings.onChanged((settings) => set({ settings })),
      api.shortcut.onStatus((shortcuts) => set({ shortcuts })),
      api.capture.onStatus((capture) => set({ capture })),
      api.window.onClickThrough((clickThrough) => set({ clickThrough })),
      api.window.onCollapsed((collapsed) => set({ collapsed })),
      api.window.onShown(() => void useSettingsStore.getState().refreshCapture()),
    ];
    void useSettingsStore.getState().refreshCapture();
    void api.window.getClickThrough().then((r) => {
      if (r.ok) set({ clickThrough: r.value });
    });
    void api.window.getCollapsed().then((r) => {
      if (r.ok) set({ collapsed: r.value });
    });
    let active = true;
    void Promise.all([api.settings.get(), api.app.info(), api.shortcut.getStatus()]).then(
      ([settings, info, shortcuts]) => {
        if (!active) return;
        if (!settings.ok || !info.ok || !shortcuts.ok) {
          const failed = [settings, info, shortcuts].find((r) => !r.ok);
          set({ error: failed && !failed.ok ? failed.error.message : 'Something went wrong.', ready: true });
          return;
        }
        set({ settings: settings.value, info: info.value, shortcuts: shortcuts.value, ready: true });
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

  async setTheme(theme) {
    const result = await window.sideglass.settings.update({ theme });
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async setCrashReports(on) {
    const result = await window.sideglass.settings.update({ crashReports: on });
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async setCompactMode(on) {
    const result = await window.sideglass.settings.update({ compactMode: on });
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async updateListening(patch) {
    const result = await window.sideglass.settings.update(patch);
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async setScreenContext(on) {
    const result = await window.sideglass.settings.update({ screenContext: on });
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async selectMode(id) {
    const result = await window.sideglass.settings.update({ selectedModeId: id });
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async updateDetection(patch) {
    const result = await window.sideglass.settings.update(patch);
    if (result.ok) set({ settings: result.value, error: null });
    else set({ error: result.error.message });
  },

  async changeShortcut(name, accelerator) {
    const result = await window.sideglass.shortcut.change(name, accelerator);
    if (result.ok) {
      set({ shortcuts: result.value, shortcutError: null });
      return true;
    }
    set({ shortcutError: { name, message: result.error.message } });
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
