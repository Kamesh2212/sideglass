import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Settings } from '../../src/shared/settings';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const DEFAULTS = {
  alwaysOnTop: true,
  shortcut: 'Control+Space',
  clickThroughShortcut: 'Control+Shift+Space',
  moveUpShortcut: 'Control+Alt+Up',
  moveDownShortcut: 'Control+Alt+Down',
  moveLeftShortcut: 'Control+Alt+Left',
  moveRightShortcut: 'Control+Alt+Right',
  scrollUpShortcut: 'Control+Alt+PageUp',
  scrollDownShortcut: 'Control+Alt+PageDown',
  opacity: 100,
  compactMode: false,
  captureProtection: false,
  startWithWindows: false,
  windowBounds: null,
  chatTarget: null,
  listenMicrophone: true,
  listenSystemAudio: true,
  microphoneDeviceId: null,
  transcriptRetentionDays: 0,
  detectionEnabled: false,
  detectionTypes: [
    'direct_question',
    'follow_up_question',
    'technical_question',
    'coding_question',
    'system_design_question',
    'clarification_request',
  ],
  detectionMinConfidence: 0.6,
  detectionModel: null,
  autoAnswer: false,
  contextSeconds: 60,
  selectedModeId: 'general',
  screenContext: false,
  askScreenShortcut: 'Control+Alt+S',
  summarizeOnStop: false,
  theme: 'system',
  crashReports: false,
  autoUpdate: false,
};

// The window manager saves the window's bounds too (tested in window.spec.ts); this test is about the other keys.
const strip = <T extends { ok: boolean; value?: unknown }>(r: T) =>
  ({ ...r, value: { ...(r.value as object), windowBounds: null } }) as T;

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

    expect(strip(await page.evaluate(() => window.sideglass.settings.get()))).toEqual({ ok: true, value: DEFAULTS });

    // The event is received once per change, and stops after unsubscribe.
    await page.evaluate(() => {
      const w = window as unknown as { seen: unknown[]; off: () => void };
      w.seen = [];
      w.off = window.sideglass.settings.onChanged((s) => w.seen.push(s));
    });
    const updated = await page.evaluate(() => window.sideglass.settings.update({ alwaysOnTop: false }));
    expect(strip(updated)).toEqual({ ok: true, value: { ...DEFAULTS, alwaysOnTop: false } });
    await expect.poll(() => page.evaluate(() => (window as unknown as { seen: unknown[] }).seen.length)).toBe(1);
    expect(
      strip({ ok: true, value: await page.evaluate(() => (window as unknown as { seen: Settings[] }).seen[0]!) }).value,
    ).toEqual({ ...DEFAULTS, alwaysOnTop: false });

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
          { clickThroughShortcut: 'Alt+Space' },
          { opacity: 'half' },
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
    await quitApp(app);
    ({ app, page } = await launchApp(userData));
    // The window manager now saves the window's bounds too; this test is about the other settings.
    expect(await page.evaluate(() => window.sideglass.settings.get())).toMatchObject({
      ok: true,
      value: { shortcut: 'Control+Space', captureProtection: false, alwaysOnTop: false },
    });
  } finally {
    await quitApp(app);
  }
});
