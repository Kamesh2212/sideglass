// Issue 21: search. Only made-up text and a closed AI port: nothing here may reach a real provider.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { filesContaining } from '../helpers/raw-files';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const M_TITLE = 'budgetmarker7741';
const M_MSG = 'zebramigration5512';
const M_SEG = 'lemurrollout3380';
const M_ANS = 'quokkaaudit9907';
const M_NOTES = 'walrusplan2264';
const M_KB = 'pelicanpolicy6618';
const ALL = [M_TITLE, M_MSG, M_SEG, M_ANS, M_NOTES, M_KB];

test.describe.configure({ timeout: 120_000 });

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

async function seed(): Promise<void> {
  await app!.evaluate(
    (_e, m) => {
      (globalThis as unknown as { __sideglassTest: { seed: (s: unknown) => void } }).__sideglassTest.seed({
        conversations: [
          {
            title: `Quarterly ${m.title}`,
            messages: [`What about the ${m.msg} schedule?`, `The ${m.msg} lands in May.`],
          },
        ],
        sessions: [
          {
            title: 'Weekly sync',
            segments: ['Hello everyone.', `We should discuss the ${m.seg} today.`, 'Thanks all.'],
            answers: [`Who owns the ${m.ans}?`],
            notes: `Agreed on the ${m.notes}.`,
          },
        ],
      });
    },
    { title: M_TITLE, msg: M_MSG, seg: M_SEG, ans: M_ANS, notes: M_NOTES },
  );
  const added = await page.evaluate(
    (text) => window.sideglass.knowledge.addNote({ title: 'Onboarding handbook', text }),
    `New hires read the ${M_KB} first.`,
  );
  expect(added.ok).toBe(true);
}

async function searchFor(text: string): Promise<void> {
  await page.keyboard.press('Control+k');
  const input = page.getByTestId('search-input');
  await expect(input).toBeFocused();
  await input.fill(text);
}

test('AC1/AC3: finds every kind, and a click opens the item at the right place', async () => {
  await seed();
  // Ctrl+K opens the history with the field focused.
  await searchFor(M_TITLE);
  await expect(page.getByTestId('search-group-conversation')).toBeVisible();

  await page.getByTestId('search-input').fill(M_MSG);
  const messages = page.getByTestId('search-group-message').getByTestId('search-result');
  await expect(messages).toHaveCount(2);
  await expect(page.getByTestId('search-hit').first()).toContainText(M_MSG);
  await messages.first().click();
  await expect(page.getByTestId('message-list')).toBeVisible();
  const flashed = page.locator('[data-flash="true"]');
  await expect(flashed).toContainText(M_MSG);

  await searchFor(M_SEG);
  await page.getByTestId('search-group-segment').getByTestId('search-result').click();
  await expect(page.getByTestId('session-view')).toBeVisible();
  await expect(page.locator('[data-testid="transcript-line"][data-flash="true"]')).toContainText(M_SEG);

  await page.keyboard.press('Control+k');
  await page.getByTestId('search-input').fill(M_ANS);
  await page.getByTestId('search-group-answer').getByTestId('search-result').click();
  await expect(page.locator('[data-testid="answer-item"][data-flash="true"]')).toBeVisible();

  await page.keyboard.press('Control+k');
  await page.getByTestId('search-input').fill(M_NOTES);
  await page.getByTestId('search-group-notes').getByTestId('search-result').click();
  await expect(page.getByTestId('session-tab-notes')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Control+k');
  await page.getByTestId('search-input').fill(M_KB);
  await page.getByTestId('search-group-knowledge').getByTestId('search-result').click();
  await expect(page.getByTestId('settings-view')).toBeVisible();
  await expect(page.getByTestId('knowledge-preview-text')).toContainText(M_KB);

  // Filters and limits work through the same channel.
  const only = await page.evaluate(
    (q) => window.sideglass.search.query({ text: q, kinds: ['segment'], limit: 1 }),
    M_MSG,
  );
  expect(only.ok && only.value.length).toBe(0);
  const tooShort = await page.evaluate(() => window.sideglass.search.query({ text: 'a' }));
  expect(tooShort.ok).toBe(false);
});

test('AC2: nothing searchable is on disk', async () => {
  await seed();
  await searchFor(M_MSG);
  await expect(page.getByTestId('search-group-message')).toBeVisible();
  for (const marker of [M_TITLE, M_SEG, M_ANS, M_NOTES, M_KB]) {
    const found = await page.evaluate((q) => window.sideglass.search.query({ text: q }), marker);
    expect(found.ok && found.value.length, marker).toBeGreaterThan(0);
  }
  // The files are read after the app has quit, so nothing is locked.
  await quitApp(app!);
  app = null;
  for (const marker of ALL) expect(await filesContaining(userData, marker), marker).toEqual([]);
});

test('AC2: a clear drops the index; a later search finds nothing of the old data', async () => {
  await seed();
  await searchFor(M_MSG);
  await expect(page.getByTestId('search-group-message')).toBeVisible();
  const cleared = await page.evaluate(() => window.sideglass.history.clear());
  expect(cleared.ok).toBe(true);
  const after = await page.evaluate((q) => window.sideglass.search.query({ text: q }), M_MSG);
  expect(after.ok && after.value).toEqual([]);
  await page.getByTestId('search-input').fill(`${M_MSG} `);
  await expect(page.getByTestId('search-empty')).toBeVisible();
});

test('AC6: main stays responsive while a large index is built', async () => {
  await app!.evaluate(() => {
    (globalThis as unknown as { __sideglassTest: { seed: (s: unknown) => void } }).__sideglassTest.seed({
      fillerMessages: 2000,
    });
  });
  const slowest = await page.evaluate(async () => {
    const started = window.sideglass.search.query({ text: 'bulkterm', kinds: ['message'], limit: 5 });
    let worst = 0;
    for (let i = 0; i < 15; i++) {
      const t = performance.now();
      await window.sideglass.settings.get();
      worst = Math.max(worst, performance.now() - t);
    }
    const result = await started;
    return { worst, found: result.ok ? result.value.length : -1 };
  });
  expect(slowest.found).toBe(5);
  expect(slowest.worst).toBeLessThan(500);
});
