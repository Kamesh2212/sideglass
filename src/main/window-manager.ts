import { BrowserWindow, nativeTheme, screen } from 'electron';
import type { Emit } from './ipc/emit';
import { clampOpacity } from '../shared/settings';
import type { SettingsService } from './settings-service';
import {
  barBounds,
  boundsToSave,
  COMPACT_HEIGHT,
  fullBounds,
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
  /** Called when the user closes the window (its X button): it hides, and a listening session must end. */
  onUserClose?: () => void;
  /** Called after click-through was switched on or off (the page and the tray show it). */
  onClickThroughChange: (on: boolean) => void;
  /** Called after the window became a bar (true) or full size (false). */
  onCollapsedChange: (collapsed: boolean) => void;
}

export interface WindowManager {
  create(): BrowserWindow;
  getWindow(): BrowserWindow | null;
  show(): void;
  hide(): void;
  /** Hides the window for a screen capture. True when it was visible and must be given back with `restoreAfterCapture`. */
  hideForCapture(): boolean;
  restoreAfterCapture(): void;
  toggle(): void;
  minimise(): void;
  /** Moves the window one step (40 px), staying inside the work area. Does nothing while it is hidden. */
  move(direction: Direction): void;
  /** Mouse clicks pass to the window behind. Never stored: it is off at every start. */
  setClickThrough(on: boolean): void;
  toggleClickThrough(): void;
  isClickThrough(): boolean;
  /** Compact mode: full size (true) or the bar (false). Does nothing when compact mode is off. */
  setExpanded(expanded: boolean): void;
  isCollapsed(): boolean;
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
  /** The height the window has when it is not a bar. Saved instead of the bar's height. */
  let fullHeight = 0;
  /** The window is a bar right now (the window itself, not the wish: see `applyLayout`). */
  let bar = false;
  /** Compact mode only: the page wants the full size. Starts as the bar, so the window never opens big and shrinks. */
  let expanded = true;

  function saveBounds(): void {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    const { x, y, width, height } = boundsToSave(win.getBounds(), fullHeight, bar);
    if (!bar) fullHeight = height;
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

  /** Makes the window a bar or full size, as compact mode and `expanded` ask. */
  function applyLayout(): void {
    if (!win || win.isDestroyed()) return;
    const wantBar = settings.get().compactMode && !expanded;
    if (wantBar === bar) return;
    const current = win.getBounds();
    if (wantBar) {
      fullHeight = current.height;
      // Set first: the resize events of the change below must save the full size.
      bar = true;
      win.setMinimumSize(MIN_SIZE.width, COMPACT_HEIGHT);
      applyExactBounds(win, barBounds(current));
    } else {
      bar = false;
      win.setMinimumSize(MIN_SIZE.width, MIN_SIZE.height);
      applyExactBounds(win, fullBounds(current, fullHeight, screen.getAllDisplays(), screen.getPrimaryDisplay()));
    }
    options.onCollapsedChange(bar);
  }

  settings.onChange((next, previous) => {
    if (next.compactMode !== previous.compactMode) {
      // Turning it on in Settings must not hide Settings: it shrinks when the page lets go of focus.
      expanded = true;
      applyLayout();
    }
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
      fullHeight = bounds.height;
      options.onCreated(created);
      applyAlwaysOnTop(settings.get().alwaysOnTop);
      applyOpacity(settings.get().opacity);
      expanded = !settings.get().compactMode;
      applyLayout();

      created.once('ready-to-show', () => {
        if (options.startHidden) return;
        // A start as the bar must stay the bar: showing it with focus would make the page grow it at once.
        // A click, the shortcut or a reply grows it, as always.
        if (bar) created.showInactive();
        else show();
      });
      created.on('move', scheduleSave);
      created.on('resize', scheduleSave);
      created.on('blur', options.onLoseFocus);
      created.webContents.on('did-start-loading', options.onLoseFocus);
      created.on('close', (event) => {
        if (quitting) return;
        event.preventDefault();
        hide();
        options.onUserClose?.();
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
    hideForCapture() {
      if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return false;
      win.hide();
      return true;
    },
    restoreAfterCapture() {
      if (!win || win.isDestroyed()) return;
      win.showInactive();
      win.focus();
    },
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
    setExpanded(next) {
      expanded = next;
      applyLayout();
    },
    isCollapsed: () => bar,
    move(direction) {
      if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
      const current = win.getBounds();
      const next = moveBounds(current, direction, screen.getAllDisplays(), screen.getPrimaryDisplay());
      // Not `setPosition`: at fractional display scales Windows then grows the window by a pixel or two.
      if (next.x !== current.x || next.y !== current.y) applyExactBounds(win, next);
    },
    markQuitting() {
      quitting = true;
      saveBounds();
    },
    flush: saveBounds,
    resetPosition() {
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      const target = restoreBounds(null, screen.getAllDisplays(), screen.getPrimaryDisplay());
      fullHeight = target.height;
      applyExactBounds(win, bar ? barBounds(target) : target);
    },
  };
}
