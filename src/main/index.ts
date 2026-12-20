import { app, BrowserWindow, ipcMain, protocol, session } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { contract } from '../shared/ipc';
import { APP_ORIGIN, APP_SCHEME, createAppProtocolHandler, DEV_CSP } from './app-protocol';
import { createAppHandlers } from './ipc/app-handlers';
import { registerHandlers } from './ipc/register';
import { isTrustedFrame, originOf } from './ipc/sender';
import { applySecurity } from './security';

// Tests point this at a temporary folder so they never touch real data.
if (process.env.SIDEGLASS_USER_DATA) app.setPath('userData', process.env.SIDEGLASS_USER_DATA);

// A Forge dev server URL exists only under `npm start`. Anything else (packaged, or unpackaged under Playwright)
// loads the built renderer through app://.
const devServerUrl = MAIN_WINDOW_VITE_DEV_SERVER_URL;

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

applySecurity(app);

const allowedOrigin = (devServerUrl && originOf(devServerUrl)) || APP_ORIGIN;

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
  void win.loadURL(devServerUrl ?? `${APP_ORIGIN}/`);
}

void app.whenReady().then(() => {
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
    createAppHandlers({
      name: app.getName(),
      version: app.getVersion(),
      electronVersion: process.versions.electron,
      osRelease: os.release(),
    }),
    (event) =>
      isTrustedFrame(
        { url: event.senderFrame?.url ?? null, isMainFrame: event.senderFrame?.parent === null },
        allowedOrigin,
      ),
  );
  createWindow();
});

app.on('window-all-closed', () => app.quit());
