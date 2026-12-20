import { describe, expect, it, vi } from 'vitest';
import { applySecurity, hardenWebContents, type HardenableContents } from '../../src/main/security';

function fakeContents() {
  const listeners = new Map<string, (event: { preventDefault(): void }) => void>();
  let openHandler: (() => { action: string }) | undefined;
  let requestHandler: ((...args: never[]) => void) | undefined;
  let checkHandler: (() => boolean) | undefined;
  const contents = {
    on: (event: string, listener: (event: { preventDefault(): void }) => void) => void listeners.set(event, listener),
    setWindowOpenHandler: (h: () => { action: 'deny' }) => void (openHandler = h),
    session: {
      setPermissionRequestHandler: (h: (...args: never[]) => void) => void (requestHandler = h),
      setPermissionCheckHandler: (h: () => boolean) => void (checkHandler = h),
    },
  } as unknown as HardenableContents;
  return {
    contents,
    listeners,
    open: () => openHandler?.(),
    request: () => requestHandler,
    check: () => checkHandler?.(),
  };
}

describe('hardenWebContents', () => {
  it('prevents navigation, redirects and webview attachment', () => {
    const f = fakeContents();
    hardenWebContents(f.contents);
    for (const name of ['will-navigate', 'will-redirect', 'will-attach-webview']) {
      const preventDefault = vi.fn();
      f.listeners.get(name)?.({ preventDefault });
      expect(preventDefault, name).toHaveBeenCalledOnce();
    }
  });

  it('denies new windows and every permission request and check', () => {
    const f = fakeContents();
    hardenWebContents(f.contents);
    expect(f.open()).toEqual({ action: 'deny' });
    const callback = vi.fn();
    (f.request() as unknown as (...a: unknown[]) => void)({}, 'media', callback);
    expect(callback).toHaveBeenCalledWith(false);
    expect(f.check()).toBe(false);
  });

  it('is applied to every web contents that is created', () => {
    let created: ((e: unknown, c: HardenableContents) => void) | undefined;
    applySecurity({ on: (_e, l) => void (created = l) });
    const f = fakeContents();
    created?.({}, f.contents);
    expect(f.listeners.has('will-navigate')).toBe(true);
  });
});
