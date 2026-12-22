import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

let userData: string;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  userData = await makeUserData();
});
test.afterEach(async () => {
  await quitApp(app);
  await removeUserData(userData);
});

const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds());
const savedBounds = (dir: string) => {
  const db = new DatabaseSync(path.join(dir, 'sideglass.db'));
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'windowBounds'").get() as
      { value: string } | undefined;
    return row ? (JSON.parse(row.value) as { x: number; y: number; width: number; height: number } | null) : null;
  } finally {
    db.close();
  }
};
const writeBounds = (dir: string, value: unknown) => {
  const db = new DatabaseSync(path.join(dir, 'sideglass.db'));
  try {
    db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run(
      'windowBounds',
      JSON.stringify(value),
      Date.now(),
    );
  } finally {
    db.close();
  }
};

test('AC1: frameless, resizable, minimum size, no maximise, always on top', async () => {
  ({ app, page } = await launchApp(userData));
  const info = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    return {
      resizable: w.isResizable(),
      maximizable: w.isMaximizable(),
      fullscreenable: w.isFullScreenable(),
      min: w.getMinimumSize(),
      onTop: w.isAlwaysOnTop(),
      visible: w.isVisible(),
      frameDx: w.getBounds().width - w.getContentBounds().width,
      frameDy: w.getBounds().height - w.getContentBounds().height,
    };
  });
  expect(info).toMatchObject({
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    min: [320, 360],
    onTop: true,
    visible: true,
  });
  // No frame: the content fills the window (a couple of pixels of display scaling rounding aside).
  expect(info.frameDx).toBeLessThanOrEqual(2);
  expect(info.frameDy).toBeLessThanOrEqual(2);
  const size = await bounds();
  expect(size.width).toBeGreaterThanOrEqual(418);
  expect(size.width).toBeLessThanOrEqual(422);
});

test('AC1: always on top follows the setting at once, without a restart', async () => {
  ({ app, page } = await launchApp(userData));
  const onTop = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isAlwaysOnTop());
  expect(await onTop()).toBe(true);
  await page.evaluate(() => window.sideglass.settings.update({ alwaysOnTop: false }));
  await expect.poll(onTop).toBe(false);
  await page.evaluate(() => window.sideglass.settings.update({ alwaysOnTop: true }));
  await expect.poll(onTop).toBe(true);
});

test('AC1: the title bar drags and its buttons do not', async () => {
  ({ app, page } = await launchApp(userData));
  const regions = await page.evaluate(() => {
    const region = (el: Element) => getComputedStyle(el).getPropertyValue('-webkit-app-region');
    const bar = document.querySelector('[data-testid="titlebar"]')!;
    return { bar: region(bar), buttons: [...bar.querySelectorAll('button')].map(region) };
  });
  expect(regions.bar).toBe('drag');
  expect(regions.buttons).toEqual(['no-drag', 'no-drag', 'no-drag', 'no-drag', 'no-drag']);
  const names = await page
    .getByTestId('titlebar')
    .getByRole('button')
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? e.textContent));
  expect(names).toEqual(['Capture: visible', 'Listen', 'Settings', 'Minimise', 'Hide to tray']);
});

test('AC2: bounds survive a restart, without growing', async () => {
  ({ app, page } = await launchApp(userData));
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setBounds({ x: 120, y: 90, width: 480, height: 560 }),
  );
  const set = await bounds();
  await expect.poll(() => savedBounds(userData)).toEqual(set);
  await quitApp(app);

  for (let i = 0; i < 2; i++) {
    ({ app, page } = await launchApp(userData));
    const again = await bounds();
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs(again[key] - set[key]), `${key} on start ${i + 1}`).toBeLessThanOrEqual(2);
    }
    if (i === 0) await quitApp(app);
  }
});

test('AC2: a saved position on a missing display is corrected', async () => {
  ({ app, page } = await launchApp(userData));
  await quitApp(app);
  writeBounds(userData, { x: 20000, y: 15000, width: 420, height: 640 });
  ({ app, page } = await launchApp(userData));
  const check = await app.evaluate(({ BrowserWindow, screen }) => {
    const b = BrowserWindow.getAllWindows()[0]!.getBounds();
    const wa = screen.getPrimaryDisplay().workArea;
    return { b, wa };
  });
  expect(check.b.x).toBeGreaterThanOrEqual(check.wa.x);
  expect(check.b.x + 100).toBeLessThanOrEqual(check.wa.x + check.wa.width);
  expect(check.b.y).toBeGreaterThanOrEqual(check.wa.y);
  expect(check.b.y + 40).toBeLessThanOrEqual(check.wa.y + check.wa.height);
});
