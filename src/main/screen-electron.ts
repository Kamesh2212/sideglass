import { desktopCapturer, dialog, nativeImage, screen, type BrowserWindow } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import { MAX_CAPTURE_SIDE, MAX_UPLOAD_BYTES } from '../shared/screen';
import { fitWithin } from '../services/screen/image-format';
import type { ImageCodec, ImageHandle } from '../services/screen/image-processing';
import type { ScreenSources } from '../services/screen/screen-service';
import type { TestHooks } from './test-hooks';

/** Electron's `nativeImage` as the codec the image code needs. No dependency is added. */
export function createNativeCodec(): ImageCodec {
  const wrap = (image: Electron.NativeImage): ImageHandle => ({
    width: () => image.getSize().width,
    height: () => image.getSize().height,
    resize: (width, height) => wrap(image.resize({ width, height, quality: 'best' })),
    toJPEG: (quality) => image.toJPEG(quality),
    toPNG: () => image.toPNG(),
  });
  return {
    decode(bytes) {
      const image = nativeImage.createFromBuffer(bytes);
      return image.isEmpty() ? null : wrap(image);
    },
  };
}

/** Give the compositor a moment to redraw without the window before the screen is read. */
const HIDE_SETTLE_MS = 250;
const LIST_THUMBNAIL = { width: 320, height: 180 };

export interface ElectronSourcesOptions {
  getWindow: () => BrowserWindow | null;
  hideForCapture: () => boolean;
  restoreAfterCapture: () => void;
  /** Set only by an unpackaged test build. */
  testScreen: () => NonNullable<TestHooks['screen']> | null;
}

export function createElectronSources(options: ElectronSourcesOptions): ScreenSources {
  /** The app's own window is out of the picker, and is hidden for a capture unless capture protection already hides it. */
  async function whileWindowIsAway<T>(run: () => Promise<T>): Promise<T> {
    const win = options.getWindow();
    const protectedOn = !!win && !win.isDestroyed() && win.isContentProtected();
    const hidden = protectedOn ? false : options.hideForCapture();
    try {
      if (hidden) await new Promise((r) => setTimeout(r, HIDE_SETTLE_MS));
      return await run();
    } finally {
      if (hidden) options.restoreAfterCapture();
    }
  }

  async function grab(match: (s: Electron.DesktopCapturerSource) => boolean, side: { width: number; height: number }) {
    const found = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: side });
    const source = found.find(match);
    if (!source || source.thumbnail.isEmpty()) return null;
    return source.thumbnail.toPNG();
  }

  function displaySide(displayId: string | undefined): { width: number; height: number } {
    const display = screen.getAllDisplays().find((d) => String(d.id) === displayId) ?? screen.getPrimaryDisplay();
    const real = { width: display.size.width * display.scaleFactor, height: display.size.height * display.scaleFactor };
    return fitWithin(Math.round(real.width), Math.round(real.height), MAX_CAPTURE_SIDE);
  }

  return {
    async list() {
      const test = options.testScreen();
      if (test?.image) {
        const bytes = await readFile(test.image);
        return [{ id: 'screen:test:0', name: 'Test screen', kind: 'screen', thumbnail: bytes }];
      }
      const own = options.getWindow()?.getMediaSourceId();
      const found = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: LIST_THUMBNAIL });
      return found
        .filter((s) => s.id !== own && !s.thumbnail.isEmpty())
        .map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.id.startsWith('screen:') ? ('screen' as const) : ('window' as const),
          thumbnail: s.thumbnail.toPNG(),
        }));
    },

    async capture(sourceId) {
      const test = options.testScreen();
      if (test?.image) {
        if (test.captureDelayMs > 0) await new Promise((r) => setTimeout(r, test.captureDelayMs));
        return sourceId === 'screen:test:0' ? readFile(test.image) : null;
      }
      return whileWindowIsAway(async () => {
        if (sourceId.startsWith('screen:')) {
          const wanted = (
            await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
          ).find((s) => s.id === sourceId);
          return grab((s) => s.id === sourceId, displaySide(wanted?.display_id));
        }
        return grab((s) => s.id === sourceId, { width: MAX_CAPTURE_SIDE, height: MAX_CAPTURE_SIDE });
      });
    },

    async captureUnderWindow() {
      const test = options.testScreen();
      if (test?.image) {
        if (test.captureDelayMs > 0) await new Promise((r) => setTimeout(r, test.captureDelayMs));
        return readFile(test.image);
      }
      const win = options.getWindow();
      const display =
        win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
      return whileWindowIsAway(() =>
        grab((s) => s.id.startsWith('screen:') && s.display_id === String(display.id), displaySide(String(display.id))),
      );
    },
  };
}

/**
 * The file dialog for an upload. PNG and JPEG only; the content is checked again by its first bytes. Reads at most one
 * byte past the limit so a huge file is never loaded.
 */
export function createFilePicker(
  getWindow: () => BrowserWindow | null,
  testScreen: () => NonNullable<TestHooks['screen']> | null,
): () => Promise<Buffer | null> {
  return async () => {
    const test = testScreen();
    let file: string | undefined;
    if (test?.uploadFile) file = test.uploadFile;
    else {
      const options: Electron.OpenDialogOptions = {
        title: 'Choose an image',
        properties: ['openFile'],
        filters: [{ name: 'PNG or JPEG', extensions: ['png', 'jpg', 'jpeg'] }],
      };
      const win = getWindow();
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (result.canceled) return null;
      file = result.filePaths[0];
    }
    if (!file) return null;
    const size = (await stat(file)).size;
    // Too large is reported by the validator; an oversized file is not read at all.
    if (size > MAX_UPLOAD_BYTES) return Buffer.alloc(MAX_UPLOAD_BYTES + 1);
    return readFile(file);
  };
}
