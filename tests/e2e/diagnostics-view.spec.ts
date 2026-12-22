// Issue 21: the diagnostics screen. Made-up markers stand in for a key, a title, a message and a transcript line.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const KEY = 'sk-test-e2e-diagnosticsmarker-4471';
const TITLE = 'titlemarker8812';
const MSG = 'messagemarker3390';
const SEG = 'transcriptmarker1167';
const MARKERS = [KEY, TITLE, MSG, SEG, 'diagnosticsmarker'];

let userData: string;
let app: ElectronApplication | null = null;
let page: Page;

test.beforeEach(async () => {
  userData = await makeUserData();
  ({ app, page } = await launchApp(userData, { env: { SIDEGLASS_TEST_HOOKS: '1' } }));
  await page.evaluate(() => window.sideglass.history.status());
});
test.afterEach(async () => {
  if (app) await quitApp(app);
  app = null;
  await removeUserData(userData);
});

test('AC5: shows the listed fields, and Copy holds no marker string', async () => {
  await page.evaluate((k) => window.sideglass.credentials.set('openai', k), KEY);
  await app!.evaluate(
    (_e, m) =>
      (globalThis as unknown as { __sideglassTest: { seed: (s: unknown) => void } }).__sideglassTest.seed({
        conversations: [{ title: m.title, messages: [m.msg, 'ok'] }],
        sessions: [{ title: m.title, segments: [m.seg], notes: m.msg }],
      }),
    { title: TITLE, msg: MSG, seg: SEG },
  );
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.webContents.send('window:open-settings'),
  );
  await page.getByTestId('diagnostics-show').click();
  const report = page.getByTestId('diagnostics-report');
  await expect(report).toBeVisible();
  const info = await page.getByTestId('info-version').innerText();
  await expect(page.getByTestId('diag-version')).toHaveText(info);
  await expect(page.getByTestId('diag-electron')).toHaveText(await page.getByTestId('info-electron').innerText());
  await expect(page.getByTestId('diag-windows')).toHaveText(await page.getByTestId('info-windows-build').innerText());
  await expect(page.getByTestId('diag-database')).toContainText(/^ok, schema \d+, \d+ KB$/);
  await expect(page.getByTestId('diag-history')).toHaveText('ready');
  await expect(page.getByTestId('diag-openai')).toContainText('yes');
  await expect(page.getByTestId('diag-anthropic')).toContainText('no');
  await expect(page.getByTestId('diag-audio-microphone')).toBeVisible();
  await expect(page.getByTestId('diag-audio-system')).toBeVisible();
  await expect(page.getByTestId('diag-transcription')).toBeVisible();
  await expect(page.getByTestId('diag-capture')).toContainText('requested no');
  await expect(page.getByTestId('diag-log')).toContainText('app start');

  const shown = await report.innerText();
  for (const marker of MARKERS) expect(shown).not.toContain(marker);

  await page.getByTestId('diagnostics-copy').click();
  await expect(page.getByTestId('diagnostics-copy')).toHaveText('Copied');
  const copied = await page.evaluate(() => window.sideglass.diagnostics.copy());
  expect(copied.ok).toBe(true);
  const text = copied.ok ? copied.value.text : '';
  expect(text).toContain('Sideglass diagnostics');
  expect(text).toContain('OpenAI key: yes');
  for (const marker of MARKERS) expect(text).not.toContain(marker);
  const raw = JSON.stringify(await page.evaluate(() => window.sideglass.diagnostics.get()));
  for (const marker of MARKERS) expect(raw).not.toContain(marker);
});
