import { describe, expect, it } from 'vitest';
import { createCapturePermissions } from '../../src/main/capture-permissions';
import { applySecurity, hardenWebContents, type HardenableContents } from '../../src/main/security';

const MAIN = 1;
const CAPTURE = 7;

describe('capture permission decision', () => {
  it('denies everything until a capture window exists and a start is pending', () => {
    const p = createCapturePermissions();
    expect(p.allows(CAPTURE, 'media', ['audio'])).toBe(false);
    p.setContentsId(CAPTURE);
    expect(p.allows(CAPTURE, 'media', ['audio'])).toBe(false);
    expect(p.allows(CAPTURE, 'display-capture')).toBe(false);
  });

  it('allows the microphone and display capture for the capture window while a start is pending', () => {
    const p = createCapturePermissions();
    p.setContentsId(CAPTURE);
    p.beginPending();
    expect(p.allows(CAPTURE, 'media', ['audio'])).toBe(true);
    expect(p.allows(CAPTURE, 'display-capture')).toBe(true);
  });

  it('never allows the main window, even while a start is pending', () => {
    const p = createCapturePermissions();
    p.setContentsId(CAPTURE);
    p.beginPending();
    expect(p.allows(MAIN, 'media', ['audio'])).toBe(false);
    expect(p.allows(MAIN, 'display-capture')).toBe(false);
    expect(p.allows(null, 'media', ['audio'])).toBe(false);
  });

  it('refuses the camera, and every other permission, for the capture window too', () => {
    const p = createCapturePermissions();
    p.setContentsId(CAPTURE);
    p.beginPending();
    expect(p.allows(CAPTURE, 'media', ['video'])).toBe(false);
    expect(p.allows(CAPTURE, 'media', ['audio', 'video'])).toBe(false);
    expect(p.allows(CAPTURE, 'media', [])).toBe(false);
    expect(p.allows(CAPTURE, 'media')).toBe(false);
    for (const name of ['geolocation', 'notifications', 'clipboard-read', 'midi', 'openExternal', 'fullscreen']) {
      expect(p.allows(CAPTURE, name, ['audio']), name).toBe(false);
    }
  });

  it('lets a window other than the capture window write text to the clipboard, never read it', () => {
    const p = createCapturePermissions();
    p.setContentsId(CAPTURE);
    expect(p.allows(MAIN, 'clipboard-sanitized-write')).toBe(true);
    expect(p.allows(CAPTURE, 'clipboard-sanitized-write')).toBe(false);
    expect(p.allows(null, 'clipboard-sanitized-write')).toBe(false);
    expect(p.allows(MAIN, 'clipboard-read')).toBe(false);
    expect(createCapturePermissions().allows(MAIN, 'clipboard-sanitized-write')).toBe(true);
  });

  it('stops allowing once the start is no longer pending, and counts overlapping starts', () => {
    const p = createCapturePermissions();
    p.setContentsId(CAPTURE);
    p.beginPending();
    p.beginPending();
    p.endPending();
    expect(p.allows(CAPTURE, 'media', ['audio'])).toBe(true);
    p.endPending();
    expect(p.allows(CAPTURE, 'media', ['audio'])).toBe(false);
    p.endPending(); // Extra calls never go below zero.
    p.beginPending();
    expect(p.isPending()).toBe(true);
  });

  it('forgets everything when the capture window goes away', () => {
    const p = createCapturePermissions();
    p.setContentsId(CAPTURE);
    p.beginPending();
    p.setContentsId(null);
    expect(p.isPending()).toBe(false);
    expect(p.allows(CAPTURE, 'media', ['audio'])).toBe(false);
  });
});

type RequestHandler = (
  webContents: unknown,
  permission: string,
  callback: (g: boolean) => void,
  details: unknown,
) => void;
type CheckHandler = (webContents: unknown, permission: string, origin: string, details: unknown) => boolean;

function fakeContents() {
  let request: RequestHandler | undefined;
  let check: CheckHandler | undefined;
  const contents = {
    on: () => undefined,
    setWindowOpenHandler: () => undefined,
    session: {
      setPermissionRequestHandler: (h: RequestHandler) => void (request = h),
      setPermissionCheckHandler: (h: CheckHandler) => void (check = h),
    },
  } as unknown as HardenableContents;
  const ask = (id: number | undefined, permission: string, details: unknown): boolean => {
    let granted: boolean | undefined;
    request?.(id === undefined ? {} : { id }, permission, (g) => void (granted = g), details);
    return granted === true;
  };
  const ask2 = (id: number, permission: string, details: unknown): boolean =>
    check?.({ id }, permission, 'app://sideglass', details) ?? false;
  return { contents, ask, check: ask2 };
}

describe('hardenWebContents with the capture policy', () => {
  it('grants the microphone to the capture window only, while pending, and nothing to the main window', () => {
    const permissions = createCapturePermissions();
    permissions.setContentsId(CAPTURE);
    const main = fakeContents();
    const capture = fakeContents();
    hardenWebContents(main.contents, permissions);
    hardenWebContents(capture.contents, permissions);

    // Not pending: nobody.
    expect(capture.ask(CAPTURE, 'media', { mediaTypes: ['audio'] })).toBe(false);

    permissions.beginPending();
    expect(capture.ask(CAPTURE, 'media', { mediaTypes: ['audio'] })).toBe(true);
    expect(capture.ask(CAPTURE, 'display-capture', {})).toBe(true);
    expect(capture.check(CAPTURE, 'media', { mediaType: 'audio' })).toBe(true);
    expect(capture.ask(CAPTURE, 'media', { mediaTypes: ['video'] })).toBe(false);
    expect(capture.check(CAPTURE, 'media', { mediaType: 'video' })).toBe(false);
    expect(capture.check(CAPTURE, 'media', { mediaType: 'unknown' })).toBe(false);

    // The main window's session has the same policy and still gets nothing.
    expect(main.ask(MAIN, 'media', { mediaTypes: ['audio'] })).toBe(false);
    expect(main.ask(MAIN, 'display-capture', {})).toBe(false);
    expect(main.check(MAIN, 'media', { mediaType: 'audio' })).toBe(false);
    expect(main.ask(undefined, 'media', { mediaTypes: ['audio'] })).toBe(false);
  });

  it('applySecurity uses the policy for every contents; without a policy everything is denied', () => {
    let created: ((e: unknown, c: HardenableContents) => void) | undefined;
    const permissions = createCapturePermissions();
    permissions.setContentsId(CAPTURE);
    permissions.beginPending();
    applySecurity({ on: (_e, l) => void (created = l) }, permissions);
    const f = fakeContents();
    created?.({}, f.contents);
    expect(f.ask(CAPTURE, 'media', { mediaTypes: ['audio'] })).toBe(true);

    applySecurity({ on: (_e, l) => void (created = l) });
    const g = fakeContents();
    created?.({}, g.contents);
    expect(g.ask(CAPTURE, 'media', { mediaTypes: ['audio'] })).toBe(false);
  });
});
