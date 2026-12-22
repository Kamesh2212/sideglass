// Issue 23: opacity, click-through, keyboard move and scroll, compact bar. Only a local test AI server is used.
// System-wide keys cannot be sent from a test, so the shortcuts are run through the same functions they call.
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { startAiServer, type AiServer, type Reply } from '../helpers/ai-server';
import { dialects } from '../helpers/ai-fixtures';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const HOOKS = { env: { SIDEGLASS_TEST_HOOKS: '1' } };
const d = dialects.find((x) => x.id === 'anthropic')!;
let userData: string;
let server: AiServer;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  userData = await makeUserData();
  server = await startAiServer();
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl, ...HOOKS }));
});
test.afterEach(async () => {
  await quitApp(app);
  await server.close();
  await removeUserData(userData);
});

const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds());
/** The window has its first place: the same bounds twice, one animation frame of the page apart. */
async function settledBounds() {
  let previous = JSON.stringify(await bounds());
  await expect
    .poll(async () => {
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const now = JSON.stringify(await bounds());
      const same = now === previous;
      previous = now;
      return same;
    })
    .toBe(true);
  return bounds();
}
const opacity = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getOpacity());
const press = (name: string) =>
  app.evaluate((_electron, n) => {
    const hooks = (globalThis as unknown as { __sideglassTest: { shortcutActions: Record<string, () => void> } })
      .__sideglassTest;
    hooks.shortcutActions[n]!();
  }, name);
const trayItem = () =>
  app.evaluate(() => {
    const hooks = (
      globalThis as unknown as { __sideglassTest: { trayMenu: () => { label?: string; checked?: boolean }[] } }
    ).__sideglassTest;
    const item = hooks.trayMenu().find((i) => i.label === 'Click-through')!;
    return { checked: item.checked };
  });
const clickTrayItem = () =>
  app.evaluate(() => {
    const hooks = (
      globalThis as unknown as { __sideglassTest: { trayMenu: () => { label?: string; click?: () => void }[] } }
    ).__sideglassTest;
    hooks.trayMenu().find((i) => i.label === 'Click-through')!.click!();
  });
const update = (patch: Record<string, unknown>) =>
  page.evaluate((p) => window.sideglass.settings.update(p as never), patch);
const savedBounds = () => {
  const db = new DatabaseSync(path.join(userData, 'sideglass.db'));
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'windowBounds'").get() as
      { value: string } | undefined;
    return row ? (JSON.parse(row.value) as { x: number; y: number; width: number; height: number }) : null;
  } finally {
    db.close();
  }
};
async function restart(): Promise<void> {
  await quitApp(app);
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl, ...HOOKS }));
}
async function openSettings(): Promise<void> {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByTestId('settings-view')).toBeVisible();
}

test('AC1: opacity applies at once, is clamped to 30..100, and survives a restart', async () => {
  expect(await opacity()).toBe(1);
  expect(await update({ opacity: 60 })).toMatchObject({ ok: true, value: { opacity: 60 } });
  await expect.poll(opacity).toBeCloseTo(0.6, 1);
  expect(await update({ opacity: 5 })).toMatchObject({ ok: true, value: { opacity: 30 } });
  await expect.poll(opacity).toBeCloseTo(0.3, 1);
  expect(await update({ opacity: 500 })).toMatchObject({ ok: true, value: { opacity: 100 } });
  await expect.poll(opacity).toBe(1);

  await openSettings();
  const slider = page.getByTestId('opacity');
  await expect(slider).toHaveAttribute('min', '30');
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('opacity-value')).toHaveText('30%');
  await expect.poll(opacity).toBeCloseTo(0.3, 1);

  await restart();
  expect(await opacity()).toBeCloseTo(0.3, 1);
  expect(await page.evaluate(() => window.sideglass.settings.get())).toMatchObject({ value: { opacity: 30 } });
});

test('AC6: capture protection and always on top still work with opacity below 100', async () => {
  await update({ opacity: 50 });
  await openSettings();
  await page.getByTestId('capture-protection').check();
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isContentProtected()))
    .toBe(true);
  await expect(page.getByTestId('capture-chip')).toHaveText('Capture: hidden');
  expect(await page.evaluate(() => window.sideglass.capture.getStatus())).toMatchObject({
    value: { requested: true, active: true },
  });
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isAlwaysOnTop())).toBe(true);
  const button = page.getByTestId('capture-test');
  await button.click();
  await expect(button).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByTestId('capture-result')).toContainText('hidden from a screen capture');
  expect(await opacity()).toBeCloseTo(0.5, 1);
});

test('AC2: click-through toggles from its shortcut and the tray, shows a marker, and is off after a restart', async () => {
  const marker = page.getByTestId('click-through-marker');
  await expect(marker).toHaveCount(0);
  expect(await trayItem()).toEqual({ checked: false });

  await press('toggleClickThrough');
  await expect(marker).toHaveText('Click-through on (Ctrl+Shift+Space)');
  expect(await page.evaluate(() => window.sideglass.window.getClickThrough())).toMatchObject({ value: true });
  expect(await trayItem()).toEqual({ checked: true });
  // Showing the window with its own shortcut does not turn it off.
  await press('toggleWindow');
  await press('toggleWindow');
  await expect(marker).toBeVisible();

  await clickTrayItem();
  await expect(marker).toHaveCount(0);
  expect(await trayItem()).toEqual({ checked: false });
  await clickTrayItem();
  await expect(marker).toBeVisible();
  await press('toggleClickThrough');
  await expect(marker).toHaveCount(0);

  await press('toggleClickThrough');
  await expect(marker).toBeVisible();
  // Not a setting: nothing stored, and off at the next start.
  expect(await page.evaluate(() => window.sideglass.settings.get())).not.toHaveProperty('value.clickThrough');
  await restart();
  await expect(page.getByTestId('click-through-marker')).toHaveCount(0);
  expect(await page.evaluate(() => window.sideglass.window.getClickThrough())).toMatchObject({ value: false });
});

test('AC3: the move shortcuts move by 40 px and never leave the work area', async () => {
  const area = () =>
    app.evaluate(({ BrowserWindow, screen }) => {
      const b = BrowserWindow.getAllWindows()[0]!.getBounds();
      return screen.getDisplayMatching(b).workArea;
    });
  const start = await settledBounds();
  await press('moveRight');
  await expect.poll(bounds).toEqual({ ...start, x: start.x + 40 });
  await press('moveDown');
  await expect.poll(bounds).toEqual({ ...start, x: start.x + 40, y: start.y + 40 });
  await press('moveLeft');
  await press('moveUp');
  await expect.poll(bounds).toEqual(start);

  const a = await area();
  for (const name of ['moveUp', 'moveLeft']) for (let i = 0; i < 60; i++) await press(name);
  await expect.poll(bounds).toMatchObject({ x: a.x, y: a.y });
  const topLeft = await bounds();
  expect(topLeft.width).toBe(start.width);
  expect(topLeft.height).toBe(start.height);
  for (const name of ['moveDown', 'moveRight']) for (let i = 0; i < 80; i++) await press(name);
  await expect
    .poll(async () => {
      const b = await bounds();
      return [b.x + b.width, b.y + b.height];
    })
    .toEqual([a.x + a.width, a.y + a.height]);
  const bottomRight = await bounds();
  expect(bottomRight.x).toBe(a.x + a.width - bottomRight.width);
  expect(bottomRight.y).toBe(a.y + a.height - bottomRight.height);
});

test('AC4: the scroll shortcuts scroll the message list', async () => {
  await page.evaluate(async (key) => {
    await window.sideglass.history.status();
    await window.sideglass.credentials.set('anthropic', key);
  }, 'sk-ant-test-e2e-overlay-0001');
  const long = Array.from({ length: 120 }, (_, i) => `Line ${i + 1} of a long answer.`).join('\n\n');
  const reply: Reply = (ctx) => {
    const sse = ctx.sse();
    for (const e of d.head()) sse.event(e.name, e.data);
    const delta = d.delta(long);
    sse.event(delta.name, delta.data);
    for (const e of d.finale()) sse.event(e.name, e.data);
    sse.end();
  };
  server.script(d.route, reply);
  await page.getByTestId('composer').fill('long please');
  await page.getByTestId('composer').press('Enter');
  const list = page.getByTestId('message-list');
  await expect(list).toContainText('Line 120');
  const top = () => list.evaluate((el) => el.scrollTop);
  const max = await list.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(max).toBeGreaterThan(500);
  await list.evaluate((el) => (el.scrollTop = 0));
  await press('scrollDown');
  await expect.poll(top).toBeGreaterThan(100);
  const afterDown = await top();
  await press('scrollDown');
  await expect.poll(top).toBeGreaterThan(afterDown);
  const afterTwo = await top();
  await press('scrollUp');
  await expect.poll(top).toBeLessThan(afterTwo);
});

/** Recording has really begun (the button says so, so the page is listening for keys) before a key is sent. */
async function startRecording(change: Locator): Promise<void> {
  await expect(async () => {
    await change.focus();
    await expect(change).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(change).toHaveText('Press the new shortcut…', { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

test('AC7: shortcuts are configurable, a combination of ours is refused, and failures are shown', async () => {
  const registered = (a: string) => app.evaluate(({ globalShortcut }, x) => globalShortcut.isRegistered(x), a);
  expect(await registered('Control+Shift+Space')).toBe(true);
  expect(await registered('Control+Alt+Up')).toBe(true);
  expect(await registered('Control+Alt+PageDown')).toBe(true);

  const conflict = await page.evaluate(() => window.sideglass.shortcut.change('moveUp', 'Control+Alt+Down'));
  expect(conflict).toMatchObject({ ok: false, error: { code: 'shortcut_conflict' } });
  const twice = await page.evaluate(() => window.sideglass.shortcut.change('toggleWindow', 'Control+Shift+Space'));
  expect(twice).toMatchObject({ ok: false, error: { code: 'shortcut_conflict' } });

  await openSettings();
  const change = page.getByTestId('shortcut-change-moveUp');
  await startRecording(change);
  await page.keyboard.press('Control+Alt+ArrowDown');
  await expect(page.getByTestId('shortcut-error-moveUp')).toContainText('already used for "Move window down"');
  await expect(page.getByTestId('shortcut-current-moveUp')).toHaveText('Control+Alt+Up');
  await page.keyboard.press('Escape');

  await startRecording(change);
  await page.keyboard.press('Control+Alt+Shift+F7');
  await expect(page.getByTestId('shortcut-current-moveUp')).toHaveText('Control+Alt+Shift+F7');
  expect(await registered('Control+Alt+Shift+F7')).toBe(true);
  expect(await registered('Control+Alt+Up')).toBe(false);

  const taken = 'Control+Alt+Shift+F8';
  await app.evaluate(({ globalShortcut }, a) => globalShortcut.register(a, () => undefined), taken);
  const busy = await page.evaluate((a) => window.sideglass.shortcut.change('scrollUp', a), taken);
  expect(busy).toMatchObject({ ok: false, error: { code: 'shortcut_unavailable' } });
  await app.evaluate(({ BrowserWindow }) => {
    const names = [
      'toggleWindow',
      'toggleClickThrough',
      'moveUp',
      'moveDown',
      'moveLeft',
      'moveRight',
      'scrollUp',
      'askScreen',
    ];
    const status = Object.fromEntries(
      [...names, 'scrollDown'].map((n) => [n, { accelerator: 'Control+Alt+X', registered: n !== 'scrollDown' }]),
    );
    // The hidden capture window (made when Settings lists microphones) is not the page that shows the notice.
    BrowserWindow.getAllWindows()
      .find((w) => w.isVisible())!
      .webContents.send('shortcut:status', status);
  });
  await expect(page.getByTestId('shortcut-notice-scrollDown')).toBeVisible();

  await restart();
  expect(await registered('Control+Alt+Shift+F7')).toBe(true);
});

test('AC5: compact bar shrinks, grows when a reply streams, and keeps the full size in the saved bounds', async () => {
  await page.evaluate(async (key) => {
    await window.sideglass.history.status();
    await window.sideglass.credentials.set('anthropic', key);
  }, 'sk-ant-test-e2e-overlay-0002');
  const full = await settledBounds();
  expect(full.height).toBeGreaterThan(300);
  await update({ compactMode: true });
  // Turning it on does not hide the window you are working in.
  await expect.poll(async () => (await bounds()).height).toBe(full.height);

  await page.evaluate(() => window.sideglass.window.setExpanded(false));
  await expect.poll(async () => (await bounds()).height).toBeLessThanOrEqual(66);
  await expect.poll(async () => (await bounds()).height).toBeGreaterThanOrEqual(62);
  await expect.poll(async () => (await bounds()).width).toBe(full.width);
  await expect(page.getByTestId('compact-status')).toHaveText('Ready');
  await expect(page.getByTestId('composer')).toBeVisible();
  await expect(page.getByTestId('open-conversations')).not.toBeInViewport();
  // The saved size is the full one, also while the bar is showing.
  await expect.poll(() => savedBounds()?.height).toBe(full.height);

  // A running reply grows it again.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  server.script(d.route, async (ctx) => {
    const sse = ctx.sse();
    for (const e of d.head()) sse.event(e.name, e.data);
    const first = d.delta('Hel');
    sse.event(first.name, first.data);
    await Promise.race([gate, ctx.closed]);
    const rest = d.delta('lo');
    sse.event(rest.name, rest.data);
    for (const e of d.finale()) sse.event(e.name, e.data);
    sse.end();
  });
  await page.getByTestId('composer').fill('hi');
  await page.getByTestId('composer').press('Enter');
  await expect.poll(async () => (await bounds()).height).toBe(full.height);
  release();
  await expect(page.getByTestId('message-list')).toContainText('Hello');

  // Nobody is looking and the reply is done: back to the bar after 10 s.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect.poll(async () => (await bounds()).height, { timeout: 20_000 }).toBeLessThanOrEqual(66);

  // Focusing the box grows it; Escape dismisses it again.
  // (The box still has the page's focus from before, so let go of it first, as a real blur would.)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.getByTestId('composer').focus();
  await expect.poll(async () => (await bounds()).height).toBe(full.height);
  await page.getByTestId('composer').press('Escape');
  await expect.poll(async () => (await bounds()).height).toBeLessThanOrEqual(66);

  // After a restart the window opens as the bar, and the saved size is still the full one.
  await expect.poll(() => savedBounds()?.height).toBe(full.height);
  await restart();
  await expect.poll(async () => (await bounds()).height).toBeLessThanOrEqual(66);
  await expect.poll(() => savedBounds()?.height).toBe(full.height);
  await page.evaluate(() => window.sideglass.window.setExpanded(true));
  await expect.poll(async () => (await bounds()).height).toBe(full.height);

  // Turning compact mode off gives the full size back.
  await page.evaluate(() => window.sideglass.window.setExpanded(false));
  await expect.poll(async () => (await bounds()).height).toBeLessThanOrEqual(66);
  await update({ compactMode: false });
  await expect.poll(async () => (await bounds()).height).toBe(full.height);
});

test('Clear all data resets opacity, compact mode and every shortcut to the defaults', async () => {
  await update({ opacity: 40, compactMode: true });
  await page.evaluate(() => window.sideglass.shortcut.change('moveUp', 'Control+Alt+Shift+F6'));
  await page.evaluate(() => window.sideglass.shortcut.change('toggleClickThrough', 'Control+Alt+Shift+F5'));
  await expect.poll(opacity).toBeCloseTo(0.4, 1);

  expect(await page.evaluate(() => window.sideglass.app.clearAllData())).toMatchObject({ ok: true });
  const settings = await page.evaluate(() => window.sideglass.settings.get());
  expect(settings).toMatchObject({
    ok: true,
    value: {
      opacity: 100,
      compactMode: false,
      moveUpShortcut: 'Control+Alt+Up',
      clickThroughShortcut: 'Control+Shift+Space',
    },
  });
  await expect.poll(opacity).toBe(1);
  const status = await page.evaluate(() => window.sideglass.shortcut.getStatus());
  expect(status).toMatchObject({
    value: {
      moveUp: { accelerator: 'Control+Alt+Up', registered: true },
      toggleClickThrough: { accelerator: 'Control+Shift+Space', registered: true },
    },
  });
});
