import { describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import { MAX_UPLOAD_BYTES } from '../../src/shared/screen';
import { detectImageKind, fitWithin } from '../../src/services/screen/image-format';
import { holdCapture, prepareForProvider, validateUpload } from '../../src/services/screen/image-processing';
import { createImageStore } from '../../src/services/screen/image-store';
import { createScreenService, type ScreenSources } from '../../src/services/screen/screen-service';
import { createFakeCodec, fakeImage, JPEG_HEAD } from './screen-support';

const codeOf = (fn: () => unknown): string | null => {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof AppFailure ? error.error.code : 'other';
  }
};
const codeOfAsync = async (fn: () => Promise<unknown>): Promise<string | null> => {
  try {
    await fn();
    return null;
  } catch (error) {
    return error instanceof AppFailure ? error.error.code : 'other';
  }
};

describe('image format', () => {
  it('detects PNG and JPEG by their first bytes only', () => {
    expect(detectImageKind(fakeImage(1, 1))).toBe('png');
    expect(detectImageKind(fakeImage(1, 1, JPEG_HEAD))).toBe('jpeg');
    expect(detectImageKind(Buffer.from('GIF89a......'))).toBeNull();
    expect(detectImageKind(Buffer.from('MZ\u0090\u0000'))).toBeNull();
    expect(detectImageKind(Buffer.alloc(0))).toBeNull();
  });

  it('fits the long side and keeps the shape', () => {
    expect(fitWithin(3840, 2160, 1568)).toEqual({ width: 1568, height: 882 });
    expect(fitWithin(1000, 4000, 2000)).toEqual({ width: 500, height: 2000 });
    expect(fitWithin(800, 600, 1568)).toEqual({ width: 800, height: 600 });
  });
});

describe('image store', () => {
  const held = { bytes: Buffer.from('x'), width: 1, height: 1 };
  function make() {
    let time = 0;
    let n = 0;
    const store = createImageStore({ now: () => time, newId: () => `id${++n}`, ttlMs: 1000, maxImages: 2 });
    return { store, advance: (ms: number) => (time += ms) };
  }

  it('gives an image once with take, and many times with peek', () => {
    const { store } = make();
    const id = store.put(held);
    expect(store.peek(id)).toBe(held);
    expect(store.peek(id)).toBe(held);
    expect(store.take(id)).toBe(held);
    expect(store.take(id)).toBeNull();
  });

  it('forgets an image after the time to live', () => {
    const { store, advance } = make();
    const id = store.put(held);
    advance(999);
    expect(store.peek(id)).toBe(held);
    advance(2);
    expect(store.take(id)).toBeNull();
    expect(store.size).toBe(0);
  });

  it('drops the oldest image beyond the maximum, and discards and clears', () => {
    const { store } = make();
    const a = store.put(held);
    const b = store.put(held);
    const c = store.put(held);
    expect(store.peek(a)).toBeNull();
    expect(store.peek(b)).toBe(held);
    store.discard(b);
    expect(store.peek(b)).toBeNull();
    store.clear();
    expect(store.peek(c)).toBeNull();
  });
});

describe('image processing', () => {
  it('accepts PNG and JPEG uploads and reports their size', () => {
    const codec = createFakeCodec();
    expect(validateUpload(codec, fakeImage(640, 480))).toMatchObject({ width: 640, height: 480 });
    expect(validateUpload(codec, fakeImage(10, 20, JPEG_HEAD))).toMatchObject({ width: 10, height: 20 });
  });

  it('rejects other files by content, empty files, unreadable images and more than 10 MB', () => {
    const codec = createFakeCodec();
    const renamed = Buffer.from('GIF89a this is not a png, whatever the file name says');
    expect(codeOf(() => validateUpload(codec, renamed))).toBe('image_invalid');
    expect(codeOf(() => validateUpload(codec, Buffer.alloc(0)))).toBe('image_invalid');
    const broken = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2)]);
    expect(codeOf(() => validateUpload(codec, broken))).toBe('image_invalid');
    const huge = Buffer.concat([fakeImage(1, 1), Buffer.alloc(MAX_UPLOAD_BYTES)]);
    expect(codeOf(() => validateUpload(codec, huge))).toBe('image_invalid');
    const exact = Buffer.concat([fakeImage(1, 1), Buffer.alloc(MAX_UPLOAD_BYTES - fakeImage(1, 1).length)]);
    expect(exact.length).toBe(MAX_UPLOAD_BYTES);
    expect(codeOf(() => validateUpload(codec, exact))).toBeNull();
  });

  it('scales a capture to at most 2560 px on the long side', () => {
    const codec = createFakeCodec();
    expect(holdCapture(codec, fakeImage(5120, 2880))).toMatchObject({ width: 2560, height: 1440 });
    expect(holdCapture(codec, fakeImage(1920, 1080))).toMatchObject({ width: 1920, height: 1080 });
    expect(codeOf(() => holdCapture(codec, Buffer.from('not an image at all')))).toBe('capture_failed');
  });

  it('fits each provider and encodes JPEG quality 85', () => {
    const codec = createFakeCodec();
    const held = { bytes: fakeImage(2560, 1440), width: 2560, height: 1440 };
    const anthropic = prepareForProvider(codec, held, 'anthropic');
    const openai = prepareForProvider(codec, held, 'openai');
    expect(anthropic).toMatchObject({ mediaType: 'image/jpeg', width: 1568, height: 882 });
    expect(openai).toMatchObject({ mediaType: 'image/jpeg', width: 2048, height: 1152 });
    expect(codec.encoded.map((e) => e.quality)).toEqual([85, 85]);
    expect(Buffer.from(anthropic.base64, 'base64').subarray(0, 3)).toEqual(Buffer.from(JPEG_HEAD));
  });

  it('does not enlarge a small image', () => {
    const codec = createFakeCodec();
    const held = { bytes: fakeImage(300, 200), width: 300, height: 200 };
    expect(prepareForProvider(codec, held, 'openai')).toMatchObject({ width: 300, height: 200 });
  });
});

describe('screen service', () => {
  function make(options: { enabled?: boolean; file?: Buffer | null; capture?: Buffer | null } = {}) {
    const state = { enabled: options.enabled ?? true };
    const phases: string[] = [];
    const calls = { list: 0, capture: 0, pick: 0 };
    const sources: ScreenSources = {
      list: () => {
        calls.list++;
        return Promise.resolve([
          { id: 'screen:1:0', name: 'Screen 1', kind: 'screen', thumbnail: fakeImage(320, 180) },
        ]);
      },
      capture: () => {
        calls.capture++;
        return Promise.resolve(options.capture === undefined ? fakeImage(1920, 1080) : options.capture);
      },
      captureUnderWindow: () => Promise.resolve(fakeImage(1920, 1080)),
    };
    let n = 0;
    const store = createImageStore({ now: () => 0, newId: () => `img${++n}` });
    const service = createScreenService({
      enabled: () => state.enabled,
      sources,
      codec: createFakeCodec(),
      store,
      pickFile: () => {
        calls.pick++;
        return Promise.resolve(options.file === undefined ? fakeImage(800, 600) : options.file);
      },
      onPhase: (p) => phases.push(p),
    });
    return { service, state, phases, calls, store };
  }

  it('refuses everything while the setting is off, without touching the screen', async () => {
    const { service, state, calls, phases } = make({ enabled: false });
    expect(await codeOfAsync(() => service.listSources())).toBe('screen_context_off');
    expect(await codeOfAsync(() => service.capture('screen:1:0'))).toBe('screen_context_off');
    expect(await codeOfAsync(() => service.captureUnderWindow())).toBe('screen_context_off');
    expect(await codeOfAsync(() => service.upload())).toBe('screen_context_off');
    expect(codeOf(() => service.take('x', 'openai'))).toBe('screen_context_off');
    expect(calls).toEqual({ list: 0, capture: 0, pick: 0 });
    expect(phases).toEqual([]);
    state.enabled = true;
    expect(await service.listSources()).toHaveLength(1);
  });

  it('lists sources with a thumbnail data URL', async () => {
    const { service } = make();
    const [source] = await service.listSources();
    expect(source).toMatchObject({ id: 'screen:1:0', name: 'Screen 1', kind: 'screen' });
    expect(source!.thumbnail.startsWith('data:image/jpeg;base64,')).toBe(true);
  });

  it('captures, shows capturing then idle, and holds the image for sending', async () => {
    const { service, phases, store } = make();
    const image = await service.capture('screen:1:0');
    expect(image).toMatchObject({ width: 1920, height: 1080, origin: 'screen' });
    expect(image.preview.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(phases).toEqual(['capturing', 'idle']);
    expect(store.size).toBe(1);
    const sent = service.take(image.imageId, 'anthropic');
    expect(sent).toMatchObject({ mediaType: 'image/jpeg', width: 1568 });
    expect(codeOf(() => service.take(image.imageId, 'anthropic'))).toBe('image_not_available');
  });

  it('ends the capturing state when a capture fails', async () => {
    const { service, phases } = make({ capture: null });
    expect(await codeOfAsync(() => service.capture('window:9:0'))).toBe('capture_failed');
    expect(phases).toEqual(['capturing', 'idle']);
  });

  it('discards an image on cancel', async () => {
    const { service, store } = make();
    const image = await service.capture('screen:1:0');
    service.discard(image.imageId);
    expect(store.size).toBe(0);
    expect(codeOf(() => service.assertAvailable(image.imageId))).toBe('image_not_available');
  });

  it('uploads a valid file, returns null on cancel and rejects a bad file', async () => {
    expect(await make().service.upload()).toMatchObject({ origin: 'upload', width: 800, height: 600 });
    expect(await make({ file: null }).service.upload()).toBeNull();
    const bad = make({ file: Buffer.from('%PDF-1.7 not an image') });
    expect(await codeOfAsync(() => bad.service.upload())).toBe('image_invalid');
    expect(bad.store.size).toBe(0);
  });
});
