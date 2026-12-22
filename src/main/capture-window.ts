import { BrowserWindow, desktopCapturer, ipcMain, screen, session, type WebContents } from 'electron';
import { CAPTURE_CHANNELS, type CaptureCommand, type CaptureEvent } from '../capture/protocol';
import { AudioErrorCodeSchema, type AudioErrorCode, type AudioSource } from '../shared/audio';
import { AudioCaptureError, type CaptureTransport } from '../services/audio/audio-capture-service';
import { APP_SCHEME, CAPTURE_CSP, DEV_CSP, createAppProtocolHandler } from './app-protocol';
import type { CapturePermissionState } from './capture-permissions';

/** Name of the capture window's own session, so nothing set on it touches the main window. */
export const CAPTURE_PARTITION = 'capture';
const COMMAND_TIMEOUT_MS = 20_000;

export interface CaptureWindowOptions {
  preloadPath: string;
  /** Built page folder (`.vite/renderer/capture_window`), or null when `devUrl` is used. */
  pageRoot: string | null;
  devUrl: string | undefined;
  permissions: CapturePermissionState;
}

export interface CaptureWindow extends CaptureTransport {
  /** The capture window's web contents id, or null while there is no window. */
  contentsId(): number | null;
  /** Destroys the window (quit). */
  destroy(): void;
}

/**
 * Owns the hidden capture window: created on the first command, destroyed when no source is running.
 * Implements the transport the `AudioCaptureService` uses.
 */
export function createCaptureWindow(options: CaptureWindowOptions): CaptureWindow {
  const { permissions } = options;
  let win: BrowserWindow | null = null;
  let ready: Promise<WebContents> | null = null;
  let nextId = 1;
  let busy = 0;
  const active = new Set<AudioSource>();
  const waiting = new Map<number, (event: Extract<CaptureEvent, { type: 'done' }>) => void>();
  const frameListeners = new Set<(payload: unknown) => void>();
  const endedListeners = new Set<(source: AudioSource, code: AudioErrorCode) => void>();
  let sessionReady = false;

  function setUpSession(): void {
    if (sessionReady) return;
    sessionReady = true;
    const captureSession = session.fromPartition(CAPTURE_PARTITION);
    if (options.devUrl) {
      captureSession.webRequest.onHeadersReceived((details, callback) => {
        callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [DEV_CSP] } });
      });
    } else if (options.pageRoot) {
      captureSession.protocol.handle(APP_SCHEME, createAppProtocolHandler(options.pageRoot, CAPTURE_CSP));
    }
    // Loopback: the primary screen plus the system audio. The picture is stopped at once by the page.
    captureSession.setDisplayMediaRequestHandler(
      (_request, callback) => {
        if (!permissions.isPending()) return callback({});
        desktopCapturer
          .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
          .then((sources) => {
            const primary = String(screen.getPrimaryDisplay().id);
            const source = sources.find((s) => s.display_id === primary) ?? sources[0];
            if (!source) return callback({});
            callback({ video: source, audio: 'loopback' });
          })
          .catch(() => callback({}));
      },
      { useSystemPicker: false },
    );
  }

  function create(): Promise<WebContents> {
    setUpSession();
    const created = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      skipTaskbar: true,
      webPreferences: {
        partition: CAPTURE_PARTITION,
        preload: options.preloadPath,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        nodeIntegration: false,
        webviewTag: false,
        // A hidden window must keep running its audio and timers.
        backgroundThrottling: false,
      },
    });
    win = created;
    const contents = created.webContents;
    permissions.setContentsId(contents.id);
    created.on('closed', () => {
      if (win === created) win = null;
      ready = null;
      permissions.setContentsId(null);
      active.clear();
    });
    const loaded = new Promise<WebContents>((resolve, reject) => {
      const onReady = (event: Electron.IpcMainEvent): void => {
        if (event.sender.id !== contents.id) return;
        ipcMain.removeListener(CAPTURE_CHANNELS.ready, onReady);
        resolve(contents);
      };
      ipcMain.on(CAPTURE_CHANNELS.ready, onReady);
      contents.once('did-fail-load', () => {
        ipcMain.removeListener(CAPTURE_CHANNELS.ready, onReady);
        reject(new AudioCaptureError('audio_unavailable'));
      });
    });
    void created.loadURL(options.devUrl ?? 'app://sideglass/index.html');
    return loaded;
  }

  function ensure(): Promise<WebContents> {
    ready ??= create();
    return ready.catch((error: unknown) => {
      ready = null;
      destroy();
      throw error;
    });
  }

  function destroy(): void {
    const closing = win;
    win = null;
    ready = null;
    active.clear();
    if (closing && !closing.isDestroyed()) closing.destroy();
  }

  function releaseIfIdle(): void {
    if (busy === 0 && active.size === 0) destroy();
  }

  /** Sends one command and waits for the page's answer. A start is "pending" for the whole time. */
  async function send(command: DistributiveOmit<CaptureCommand, 'id'>): Promise<CaptureEvent & { type: 'done' }> {
    busy++;
    const pending = command.cmd === 'start' || command.cmd === 'list';
    if (pending) permissions.beginPending();
    try {
      const contents = await ensure();
      const id = nextId++;
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new AudioCaptureError('audio_unavailable'));
        }, COMMAND_TIMEOUT_MS);
        waiting.set(id, (done) => {
          clearTimeout(timer);
          resolve(done);
        });
        if (contents.isDestroyed()) {
          clearTimeout(timer);
          waiting.delete(id);
          reject(new AudioCaptureError('audio_unavailable'));
          return;
        }
        contents.send(CAPTURE_CHANNELS.command, { ...command, id });
      });
    } finally {
      if (pending) permissions.endPending();
      busy--;
    }
  }

  ipcMain.on(CAPTURE_CHANNELS.frame, (event, payload: unknown) => {
    if (event.sender.id !== permissions.contentsId()) return;
    for (const listener of frameListeners) listener(payload);
  });

  ipcMain.on(CAPTURE_CHANNELS.event, (event, payload: unknown) => {
    if (event.sender.id !== permissions.contentsId()) return;
    const message = payload as Partial<CaptureEvent> | null;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'done' && typeof message.id === 'number') {
      waiting.get(message.id)?.(message as Extract<CaptureEvent, { type: 'done' }>);
      waiting.delete(message.id);
    } else if (message.type === 'ended' && (message.source === 'microphone' || message.source === 'system')) {
      const code = AudioErrorCodeSchema.safeParse(message.error);
      active.delete(message.source);
      for (const listener of endedListeners) listener(message.source, code.success ? code.data : 'audio_device_lost');
      releaseIfIdle();
    }
  });

  return {
    contentsId: () => permissions.contentsId(),
    destroy,
    async start(source, deviceId) {
      const answer = await send({ cmd: 'start', source, ...(deviceId ? { deviceId } : {}) });
      if (answer.error) {
        releaseIfIdle();
        throw new AudioCaptureError(AudioErrorCodeSchema.safeParse(answer.error).data ?? 'audio_unavailable');
      }
      active.add(source);
    },
    async stop(source) {
      if (!win) return;
      try {
        await send({ cmd: 'stop', source });
      } finally {
        active.delete(source);
        releaseIfIdle();
      }
    },
    async setPaused(source, paused) {
      if (!win) return;
      await send({ cmd: paused ? 'pause' : 'resume', source });
    },
    async listMicrophones() {
      try {
        const answer = await send({ cmd: 'list' });
        return answer.devices ?? [];
      } finally {
        releaseIfIdle();
      }
    },
    onFrame(listener) {
      frameListeners.add(listener);
      return () => void frameListeners.delete(listener);
    },
    onSourceEnded(listener) {
      endedListeners.add(listener);
      return () => void endedListeners.delete(listener);
    },
  };
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
