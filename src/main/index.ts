import { app, BrowserWindow, dialog, ipcMain, protocol, session } from 'electron';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { contract } from '../shared/ipc';
import { APP_ORIGIN, APP_SCHEME, createAppProtocolHandler, DEV_CSP } from './app-protocol';
import { createAppHandlers } from './ipc/app-handlers';
import { createEmitter } from './ipc/emit';
import { registerHandlers } from './ipc/register';
import { isTrustedFrame, originOf } from './ipc/sender';
import { createSettingsHandlers } from './ipc/settings-handlers';
import { applySecurity } from './security';
import { createSettingsService } from './settings-service';
import { resolveUserDataOverride } from './user-data';
import { DatabaseError, openDatabase } from '../services/storage/database';
import { createSettingsRepository } from '../services/storage/settings-repository';

// Tests point this at a temporary folder so they never touch real data. Ignored when packaged.
const userDataOverride = resolveUserDataOverride({ isPackaged: app.isPackaged, env: process.env });
if (userDataOverride) app.setPath('userData', userDataOverride);

// A Forge dev server URL exists only under `npm start`. Anything else (packaged, or unpackaged under Playwright)
// loads the built renderer through app://.
const devServerUrl = MAIN_WINDOW_VITE_DEV_SERVER_URL;

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

applySecurity(app);

const allowedOrigin = (devServerUrl && originOf(devServerUrl)) || APP_ORIGIN;

let mainWindow: BrowserWindow | null = null;
let database: DatabaseSync | null = null;

function createWindow(): void {
  const win = new BrowserWindow({
    width: 420,
    height: 640,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  void win.loadURL(devServerUrl ?? `${APP_ORIGIN}/`);
}

function startupErrorText(error: unknown): string {
  if (error instanceof DatabaseError && error.code === 'newer_version') {
    return 'Your data was created by a newer version of Sideglass. Update Sideglass to open it. Nothing was changed.';
  }
  return `Sideglass could not open its data.\n\nFolder: ${app.getPath('userData')}\n\nCheck that the folder is writable and that no other copy of Sideglass is running. Nothing was deleted.`;
}

void app.whenReady().then(() => {
  try {
    database = openDatabase(path.join(app.getPath('userData'), 'sideglass.db'));
  } catch (error) {
    dialog.showErrorBox('Sideglass cannot start', startupErrorText(error));
    app.exit(1);
    return;
  }
  const settings = createSettingsService(
    // No logger yet: a bad stored value silently falls back to its default.
    createSettingsRepository(database, { now: Date.now, onInvalid: () => undefined }),
  );
  const emit = createEmitter(() => mainWindow?.webContents);
  settings.onChange((next) => emit('settings:changed', next));

  if (devServerUrl) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [DEV_CSP] } });
    });
  } else {
    const rendererRoot = path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}`);
    protocol.handle(APP_SCHEME, createAppProtocolHandler(rendererRoot));
  }
  registerHandlers(
    ipcMain,
    contract,
    {
      ...createAppHandlers({
        name: app.getName(),
        version: app.getVersion(),
        electronVersion: process.versions.electron,
        osRelease: os.release(),
      }),
      ...createSettingsHandlers(settings),
    },
    (event) =>
      isTrustedFrame(
        { url: event.senderFrame?.url ?? null, isMainFrame: event.senderFrame?.parent === null },
        allowedOrigin,
      ),
  );
  createWindow();
});

app.on('will-quit', () => {
  database?.close();
  database = null;
});

app.on('window-all-closed', () => app.quit());
