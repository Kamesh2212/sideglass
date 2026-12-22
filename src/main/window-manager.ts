import { BrowserWindow, nativeTheme, screen } from 'electron';
import type { Emit } from './ipc/emit';
import { clampOpacity } from '../shared/settings';
import type { SettingsService } from './settings-service';
import {
  MIN_SIZE,
  moveBounds,
  restoreBounds,
  toggleAction,
  windowBackground,
  type Direction,
  type Rect,
} from './window-bounds';

const SAVE_DELAY_MS = 500;

export interface WindowManagerOptions {
  settings: SettingsService;
  preloadPath: string;
  iconPath: string;
  /** Started from Windows login (`--hidden`): the window is created but not shown. */
  startHidden: boolean;
  url: string;
  emit: Emit;
  /** Called right after the window is created, before it is loaded or shown (capture protection is applied then). */
  onCreated: (window: BrowserWindow) => void;
  /** Called when the window is hidden, loses focus or reloads (the shortcut manager re-registers then). */
  onLoseFocus: () => void;
  /** Called after click-through was switched on or off (the page and the tray show it). */
  onClickThroughChange: (on: boolean) => void;
}

export interface WindowManager {
  create(): BrowserWindow;
  getWindow(): BrowserWindow | null;
  show(): void;
  hide(): void;
  toggle(): void;
  minimise(): void;
  /** Moves the window one step (40 px), staying inside the work area. Does nothing while it is hidden. */
  move(direction: Direction): void;
  /** Mouse clicks pass to the window behind. Never stored: it is off at every start. */
  setClickThrough(on: boolean): void;
  toggleClickThrough(): void;
  isClickThrough(): boolean;
  /** Call on `before-quit` and on the window's `query-session-end`: closing then really closes. */
  markQuitting(): void;
  /** Saves the bounds now. */
  flush(): void;
  /** Moves and sizes the window to the default (centred) place, as on a first start. */
  resetPosition(): void;
}

/**
 * On Windows a frameless window comes out a pixel or two larger than asked at fractional display scales (125% here),
 * and not every size can be reached. Saving the result and asking for it again would grow the window on every start,
 * so a few slightly smaller requests are tried and the one that lands closest to the target is kept.
 */
function applyExactBounds(win: BrowserWindow, target: Rect): void {
  const best = { width: target.width, height: target.height };
  const bestError = { width: Infinity, height: Infinity };
  for (let shrink = 0; shrink <= 5; shrink++) {
    win.setBounds({
      ...target,
      width: Math.max(target.width - shrink, 1),
      height: Math.max(target.height - shrink, 1),
    });
    const got = win.getBounds();
    for (const key of ['width', 'height'] as const) {
      const error = Math.abs(got[key] - target[key]);
      if (error < bestError[key]) {
        bestError[key] = error;
        best[key] = Math.max(target[key] - shrink, 1);
      }
    }
  }
  win.setBounds({ ...target, ...best });
}

export function createWindowManager(options: WindowManagerOptions): WindowManager {
  const { settings } = options;
  let win: BrowserWindow | null = null;
  let quitting = false;
  let saveTimer: NodeJS.Timeout | null = null;
  let clickThrough = false;

  function saveBounds(): void {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    const { x, y, width, height } = win.getBounds();
    try {
      settings.update({ windowBounds: { x, y, width, height } });
    } catch {
      // A failed save must never break the window; the next move tries again.
    }
  }

  function scheduleSave(): void {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveBounds, SAVE_DELAY_MS);
  }

  function show(): void {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    options.emit('window:shown', undefined);
  }

  function hide(): void {
    if (!win || win.isDestroyed()) return;
    saveBounds();
    win.hide();
    options.onLoseFocus();
  }

  function applyAlwaysOnTop(on: boolean): void {
    if (win && !win.isDestroyed()) win.setAlwaysOnTop(on, 'screen-saver');
  }

  /** Percent to Electron's 0..1; the setting is already limited to 30..100. */
  function applyOpacity(percent: number): void {
    if (win && !win.isDestroyed()) win.setOpacity(clampOpacity(percent) / 100);
  }

  settings.onChange((next, previous) => {
    if (next.alwaysOnTop !== previous.alwaysOnTop) applyAlwaysOnTop(next.alwaysOnTop);
    if (next.opacity !== previous.opacity) applyOpacity(next.opacity);
  });

  return {
    create() {
      const displays = screen.getAllDisplays();
      const primary = screen.getPrimaryDisplay();
      const bounds = restoreBounds(settings.get().windowBounds, displays, primary);
      const created = new BrowserWindow({
        ...bounds,
        minWidth: MIN_SIZE.width,
        minHeight: MIN_SIZE.height,
        frame: false,
        transparent: false,
        backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),
        maximizable: false,
        fullscreenable: false,
        show: false,
        icon: options.iconPath,
        webPreferences: {
          preload: options.preloadPath,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          nodeIntegration: false,
          webviewTag: false,
        },
      });
      applyExactBounds(created, bounds);
      win = created;
      options.onCreated(created);
      applyAlwaysOnTop(settings.get().alwaysOnTop);
      applyOpacity(settings.get().opacity);

      created.once('ready-to-show', () => {
        if (!options.startHidden) show();
      });
      created.on('move', scheduleSave);
      created.on('resize', scheduleSave);
      created.on('blur', options.onLoseFocus);
      created.webContents.on('did-start-loading', options.onLoseFocus);
      created.on('close', (event) => {
        if (quitting) return;
        event.preventDefault();
        hide();
      });
      // Windows shutdown: never block it by hiding instead of closing.
      created.on('query-session-end', () => {
        quitting = true;
      });
      created.on('closed', () => {
        if (win === created) win = null;
      });
      void created.loadURL(options.url);
      return created;
    },
    getWindow: () => (win && !win.isDestroyed() ? win : null),
    show,
    hide,
    toggle() {
      if (!win || win.isDestroyed()) return;
      const action = toggleAction({
        visible: win.isVisible(),
        minimised: win.isMinimized(),
        focused: win.isFocused(),
      });
      if (action === 'hide') hide();
      else show();
    },
    minimise() {
      if (win && !win.isDestroyed()) win.minimize();
    },
    setClickThrough(on) {
      if (on === clickThrough) return;
      clickThrough = on;
      // `forward` keeps mouse-move events coming to the page; clicks still pass through.
      if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(on, on ? { forward: true } : undefined);
      options.onClickThroughChange(on);
    },
    toggleClickThrough() {
      this.setClickThrough(!clickThrough);
    },
    isClickThrough: () => clickThrough,
    move(direction) {
      if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
      const current = win.getBounds();
      const next = moveBounds(current, direction, screen.getAllDisplays(), screen.getPrimaryDisplay());
      if (next.x !== current.x || next.y !== current.y) win.setPosition(next.x, next.y);
    },
    markQuitting() {
      quitting = true;
      saveBounds();
    },
    flush: saveBounds,
    resetPosition() {
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      applyExactBounds(win, restoreBounds(null, screen.getAllDisplays(), screen.getPrimaryDisplay()));
    },
  };
}
