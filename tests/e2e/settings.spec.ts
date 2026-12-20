import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { launchApp, makeUserData, removeUserData } from './helpers';

const DEFAULTS = { alwaysOnTop: true, shortcut: 'Control+Space', captureProtection: false, windowBounds: null };

let userData: string;
test.beforeAll(async () => {
  userData = await makeUserData();
});
test.afterAll(async () => {
  await removeUserData(userData);
});

test('AC4/AC5: settings over IPC, the changed event, validation, and a restart', async () => {
  let { app, page } = await launchApp(userData);
  try {
    // AC5: all data lives in the temporary folder.
    expect(existsSync(path.join(userData, 'sideglass.db'))).toBe(true);
    expect(await app.evaluate(({ app: a }) => a.getPath('userData'))).toBe(userData);

    expect(await page.evaluate(() => window.sideglass.settings.get())).toEqual({ ok: true, value: DEFAULTS });

    // The event is received once per change, and stops after unsubscribe.
    await page.evaluate(() => {
      const w = window as unknown as { seen: unknown[]; off: () => void };
      w.seen = [];
      w.off = window.sideglass.settings.onChanged((s) => w.seen.push(s));
    });
    const updated = await page.evaluate(() => window.sideglass.settings.update({ alwaysOnTop: false }));
    expect(updated).toEqual({ ok: true, value: { ...DEFAULTS, alwaysOnTop: false } });
    await expect.poll(() => page.evaluate(() => (window as unknown as { seen: unknown[] }).seen.length)).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { seen: unknown[] }).seen[0])).toEqual({
      ...DEFAULTS,
      alwaysOnTop: false,
    });

    // Same value again: nothing really changed, so no event.
    await page.evaluate(() => window.sideglass.settings.update({ alwaysOnTop: false }));
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { seen: unknown[] }).seen.length)).toBe(1);

    await page.evaluate(() => (window as unknown as { off: () => void }).off());
    await page.evaluate(() => window.sideglass.settings.update({ alwaysOnTop: true }));
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { seen: unknown[] }).seen.length)).toBe(1);
    await page.evaluate(() => window.sideglass.settings.update({ alwaysOnTop: false }));

    // Invalid updates and windowBounds (main process only) are refused, and nothing changes.
    const bad = await page.evaluate(async () => {
      const update = window.sideglass.settings.update as (
        p: unknown,
      ) => ReturnType<typeof window.sideglass.settings.update>;
      return Promise.all(
        [
          {},
          { nope: 1 },
          { shortcut: 'Alt+Space' },
          { captureProtection: true },
          { alwaysOnTop: 'yes' },
          { windowBounds: null },
          { windowBounds: { x: 1, y: 1, width: 5, height: 5 } },
        ].map((p) => update(p)),
      );
    });
    for (const r of bad) expect(r).toMatchObject({ ok: false, error: { code: 'invalid_request' } });

    // The bridge shape.
    expect(await page.evaluate(() => Object.keys(window.sideglass.settings))).toEqual(['get', 'update', 'onChanged']);

    // Restart: the values survive.
    await app.close();
    ({ app, page } = await launchApp(userData));
    expect(await page.evaluate(() => window.sideglass.settings.get())).toEqual({
      ok: true,
      value: { ...DEFAULTS, alwaysOnTop: false },
    });
  } finally {
    await app.close();
  }
});
