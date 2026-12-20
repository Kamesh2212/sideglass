import { BrowserWindow, screen } from 'electron';
import type { Emit } from './ipc/emit';
import type { SettingsService } from './settings-service';
import { MIN_SIZE, restoreBounds, toggleAction } from './window-bounds';

const SAVE_DELAY_MS = 500;

export interface WindowManagerOptions {
  settings: SettingsService;
  preloadPath: string;
  url: string;
  emit: Emit;
  /** Called when the window is hidden, loses focus or reloads (the shortcut manager re-registers then). */
  onLoseFocus: () => void;
}

export interface WindowManager {
  create(): BrowserWindow;
  getWindow(): BrowserWindow | null;
  show(): void;
  hide(): void;
  toggle(): void;
  minimise(): void;
  /** Call on `before-quit` and on the window's `query-session-end`: closing then really closes. */
  markQuitting(): void;
  /** Saves the bounds now. */
  flush(): void;
}

export function createWindowManager(options: WindowManagerOptions): WindowManager {
  const { settings } = options;
  let win: BrowserWindow | null = null;
  let quitting = false;
  let saveTimer: NodeJS.Timeout | null = null;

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

  settings.onChange((next, previous) => {
    if (next.alwaysOnTop !== previous.alwaysOnTop) applyAlwaysOnTop(next.alwaysOnTop);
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
        backgroundColor: '#ffffff',
        maximizable: false,
        fullscreenable: false,
        show: false,
        webPreferences: {
          preload: options.preloadPath,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          nodeIntegration: false,
          webviewTag: false,
        },
      });
      win = created;
      applyAlwaysOnTop(settings.get().alwaysOnTop);

      created.once('ready-to-show', () => show());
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
    markQuitting() {
      quitting = true;
      saveBounds();
    },
    flush: saveBounds,
  };
}
