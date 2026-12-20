import { app, BrowserWindow, protocol, session } from 'electron';
import path from 'node:path';
import { APP_ORIGIN, APP_SCHEME, createAppProtocolHandler, DEV_CSP } from './app-protocol';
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
  createWindow();
});

app.on('window-all-closed', () => app.quit());
