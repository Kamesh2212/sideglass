// Only made-up keys, and only a local test server: nothing here may reach a real provider.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { startAiServer, type AiServer } from '../helpers/ai-server';
import { anthropicDialect, openaiDialect } from '../helpers/ai-fixtures';
import { launchApp, makeUserData, quitApp, removeUserData } from './helpers';

const ANTHROPIC_KEY = 'sk-ant-test-MARKER-e2e-models-4Hn8Jc2Qw7';
const OPENAI_KEY = 'sk-test-MARKER-e2e-models-9Lp3Vx5Ty1Bd';

let userData: string;
let server: AiServer;
let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  userData = await makeUserData();
  server = await startAiServer();
  ({ app, page } = await launchApp(userData, { aiBaseUrl: server.baseUrl }));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByTestId('api-keys')).toBeVisible();
});
test.afterEach(async () => {
  await quitApp(app);
  await server.close();
  await removeUserData(userData);
});

const anthropicModels = (ctx: Parameters<Parameters<AiServer['script']>[1]>[0]) =>
  ctx.json(200, {
    data: [
      {
        type: 'model',
        id: 'claude-opus-5-5',
        display_name: 'Claude Opus 5.5',
        created_at: '2026-11-01T00:00:00Z',
        lifecycle: 'active',
        max_input_tokens: 200000,
        max_tokens: 64000,
      },
    ],
    has_more: false,
    first_id: 'claude-opus-5-5',
    last_id: 'claude-opus-5-5',
  });

async function save(provider: 'anthropic' | 'openai', key: string): Promise<void> {
  await page.getByTestId(`key-input-${provider}`).fill(key);
  await page.getByTestId(`key-save-${provider}`).click();
}

test('saving a key checks it and says the key works', async () => {
  server.script(anthropicDialect.modelsRoute, anthropicModels);
  await save('anthropic', ANTHROPIC_KEY);
  await expect(page.getByTestId('key-check-anthropic')).toHaveText('Key works');
  await expect(page.getByTestId('key-state-anthropic')).toHaveText(/Saved, ends in .{4}/);
  await expect(page.getByTestId('key-check-anthropic')).toHaveAttribute('role', 'status');
  // The check went to the local server, with the key it was given.
  const [request] = server.requests(anthropicDialect.modelsRoute);
  expect(request?.headers.authorization).toBe(`Bearer ${ANTHROPIC_KEY}`);
  expect(server.requests().every((r) => r.path.startsWith('/anthropic/'))).toBe(true);
});

test('a key the provider refuses shows the invalid key text and stays saved', async () => {
  server.script(openaiDialect.modelsRoute, (ctx) =>
    ctx.json(401, openaiDialect.errorBody({ code: 'invalid_api_key', type: 'invalid_request_error' })),
  );
  await save('openai', OPENAI_KEY);
  await expect(page.getByTestId('key-check-openai')).toHaveText(/did not accept the API key/);
  await expect(page.getByTestId('key-state-openai')).toHaveText(/Saved, ends in .{4}/);
  await expect(page.getByTestId('key-input-openai')).toHaveValue('');
});

test('with the server stopped, the check shows the network text and the key stays saved', async () => {
  await server.close();
  await save('anthropic', ANTHROPIC_KEY);
  await expect(page.getByTestId('key-check-anthropic')).toHaveText(/Could not reach Anthropic/, { timeout: 20_000 });
  await expect(page.getByTestId('key-state-anthropic')).toHaveText(/Saved, ends in .{4}/);
});

test('the Check button re-checks a saved key', async () => {
  server.script(anthropicDialect.modelsRoute, (ctx) =>
    ctx.json(500, anthropicDialect.errorBody({ type: 'api_error' }), { 'x-should-retry': 'false' }),
  );
  await save('anthropic', ANTHROPIC_KEY);
  await expect(page.getByTestId('key-check-anthropic')).toHaveText(/busy or having problems/);

  server.script(anthropicDialect.modelsRoute, anthropicModels);
  await page.getByTestId('key-check-button-anthropic').click();
  await expect(page.getByTestId('key-check-anthropic')).toHaveText('Key works');
  expect(server.requests(anthropicDialect.modelsRoute)).toHaveLength(2);
});

test('replacing a key clears the old result and checks the new key', async () => {
  server.script(anthropicDialect.modelsRoute, anthropicModels, (ctx) =>
    ctx.json(401, anthropicDialect.errorBody({ type: 'authentication_error' })),
  );
  await save('anthropic', ANTHROPIC_KEY);
  await expect(page.getByTestId('key-check-anthropic')).toHaveText('Key works');
  await save('anthropic', `${ANTHROPIC_KEY}-replacement`);
  await expect(page.getByTestId('key-check-anthropic')).toHaveText(/did not accept the API key/);
  expect(server.requests(anthropicDialect.modelsRoute)[1]?.headers.authorization).toBe(
    `Bearer ${ANTHROPIC_KEY}-replacement`,
  );
});
