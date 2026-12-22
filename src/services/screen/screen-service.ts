import { AppFailure } from '../../shared/errors';
import type { ProviderId } from '../../shared/providers';
import type { ScreenImage, ScreenPhase, ScreenSource } from '../../shared/screen';
import {
  holdCapture,
  prepareForProvider,
  previewOf,
  validateUpload,
  type ImageCodec,
  type PreparedImage,
} from './image-processing';
import type { HeldImage, ImageStore } from './image-store';

/** The screen and window sources of the system. The adapter in main wraps `desktopCapturer`. */
export interface ScreenSources {
  /** Screens and windows with a thumbnail as PNG or JPEG bytes. */
  list(): Promise<{ id: string; name: string; kind: 'screen' | 'window'; thumbnail: Buffer }[]>;
  /** The source as PNG bytes at its real size, with the app's own window out of the way. Null when it is gone. */
  capture(sourceId: string): Promise<Buffer | null>;
  /** The screen under the app's window. Null when none can be found. */
  captureUnderWindow(): Promise<Buffer | null>;
}

export interface ScreenServiceOptions {
  /** The setting now. Every call is refused while it is off. */
  enabled: () => boolean;
  sources: ScreenSources;
  codec: ImageCodec;
  store: ImageStore;
  /** Asks the user for a file. Resolves with its bytes, or null when the dialog was cancelled. */
  pickFile: () => Promise<Buffer | null>;
  /** Shows or clears the "capturing" state on the page. */
  onPhase?: (phase: ScreenPhase) => void;
  /** A capture failed. Code only. */
  onFailure?: (code: string) => void;
}

export interface ScreenService {
  listSources(): Promise<ScreenSource[]>;
  capture(sourceId: string): Promise<ScreenImage>;
  /** For the shortcut: the screen under the window. */
  captureUnderWindow(): Promise<ScreenImage>;
  /** Null when the user cancelled the file dialog. */
  upload(): Promise<ScreenImage | null>;
  discard(imageId: string): void;
  /**
   * The image for a request, JPEG and within the provider's limit. It is removed from memory in the same step, so an
   * image is sent once. Fails with `image_not_available` when it is unknown or expired.
   */
  take(imageId: string, provider: ProviderId): PreparedImage;
  /** Throws `image_not_available` unless the image is still held. Does not remove it. */
  assertAvailable(imageId: string): void;
  clear(): void;
}

const THUMBNAIL_SIDE = 320;

export function createScreenService(options: ScreenServiceOptions): ScreenService {
  const { codec, store } = options;

  function requireEnabled(): void {
    if (!options.enabled()) {
      throw new AppFailure('screen_context_off', 'Screen context is turned off. Turn it on in Settings.');
    }
  }

  function present(held: HeldImage, origin: ScreenImage['origin']): ScreenImage {
    const imageId = store.put(held);
    try {
      return { imageId, preview: previewOf(codec, held), width: held.width, height: held.height, origin };
    } catch (error) {
      store.discard(imageId);
      throw error;
    }
  }

  async function capturing(run: () => Promise<Buffer | null>): Promise<ScreenImage> {
    requireEnabled();
    options.onPhase?.('capturing');
    try {
      let png: Buffer | null;
      try {
        png = await run();
      } catch (error) {
        if (error instanceof AppFailure) throw error;
        throw new AppFailure('capture_failed', 'The screen could not be captured. Try again.', true);
      }
      if (!png || png.length === 0) {
        throw new AppFailure('capture_failed', 'That screen or window is no longer available.', true);
      }
      return present(holdCapture(codec, png), 'screen');
    } catch (error) {
      options.onFailure?.(error instanceof AppFailure ? error.error.code : 'unknown');
      throw error;
    } finally {
      options.onPhase?.('idle');
    }
  }

  return {
    async listSources() {
      requireEnabled();
      let found: Awaited<ReturnType<ScreenSources['list']>>;
      try {
        found = await options.sources.list();
      } catch {
        options.onFailure?.('capture_failed');
        throw new AppFailure('capture_failed', 'The list of screens could not be read. Try again.', true);
      }
      const sources: ScreenSource[] = [];
      for (const s of found) {
        try {
          sources.push({
            id: s.id,
            name: s.name.slice(0, 300),
            kind: s.kind,
            thumbnail: previewOf(codec, { bytes: s.thumbnail, width: 1, height: 1 }, THUMBNAIL_SIDE),
          });
        } catch {
          // A source whose thumbnail cannot be read is left out.
        }
      }
      return sources;
    },

    capture: (sourceId) => capturing(() => options.sources.capture(sourceId)),
    captureUnderWindow: () => capturing(() => options.sources.captureUnderWindow()),

    async upload() {
      requireEnabled();
      const bytes = await options.pickFile();
      if (bytes === null) return null;
      return present(validateUpload(codec, bytes), 'upload');
    },

    discard(imageId) {
      store.discard(imageId);
    },

    take(imageId, provider) {
      requireEnabled();
      const held = store.take(imageId);
      if (!held) throw new AppFailure('image_not_available', 'The image is no longer available. Attach it again.');
      try {
        return prepareForProvider(codec, held, provider);
      } catch (error) {
        if (error instanceof AppFailure) throw error;
        throw new AppFailure('image_invalid', 'That image cannot be used.');
      }
    },

    assertAvailable(imageId) {
      requireEnabled();
      if (!store.peek(imageId)) {
        throw new AppFailure('image_not_available', 'The image is no longer available. Attach it again.');
      }
    },

    clear() {
      store.clear();
    },
  };
}
