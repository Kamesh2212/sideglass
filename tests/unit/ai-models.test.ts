import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import { selectChatModels } from '../../src/services/ai/openai-models';
import { startAiServer, type AiServer } from '../helpers/ai-server';
import { anthropicDialect, openaiDialect } from '../helpers/ai-fixtures';

const NOW = Date.UTC(2026, 11, 20);
const raw = (id: string, created = 1, shutdown_date?: string | null) => ({ id, created, shutdown_date });

describe('selectChatModels', () => {
  it('keeps chat model ids by prefix', () => {
    const kept = selectChatModels(
      ['gpt-6.2-sol', 'gpt-4o', 'chatgpt-4o-latest', 'o3', 'o4-mini', 'o1-pro'].map((id) => raw(id)),
      NOW,
    ).map((m) => m.id);
    expect(kept.sort()).toEqual(['chatgpt-4o-latest', 'gpt-4o', 'gpt-6.2-sol', 'o1-pro', 'o3', 'o4-mini']);
  });

  it.each([
    'text-embedding-3-large',
    'whisper-1',
    'dall-e-3',
    'omni-moderation-latest',
    'babbage-002',
    'ft:gpt-4o:acme',
    'o-series',
    'ox1',
    '',
  ])('drops %j (wrong prefix)', (id) => {
    expect(selectChatModels([raw(id)], NOW)).toEqual([]);
  });

  it.each([
    'gpt-4o-audio-preview',
    'gpt-realtime',
    'gpt-image-1',
    'gpt-4o-mini-tts',
    'gpt-4o-transcribe',
    'gpt-4o-search-preview',
    'gpt-3.5-turbo-instruct',
    'gpt-5-codex',
    'computer-use-preview',
    'gpt-5-computer-use',
    'o3-deep-research',
    'GPT-4O-AUDIO',
  ])('drops %j (not a chat model)', (id) => {
    expect(selectChatModels([raw(id)], NOW)).toEqual([]);
  });

  it('drops models past their shutdown date and keeps those still running or with an unreadable date', () => {
    const kept = selectChatModels(
      [
        raw('gpt-old', 1, '2026-12-19'),
        raw('gpt-today', 1, '2026-12-20'),
        raw('gpt-soon', 1, '2027-03-01'),
        raw('gpt-none', 1, null),
        raw('gpt-weird', 1, 'someday'),
      ],
      NOW,
    ).map((m) => m.id);
    expect(kept.sort()).toEqual(['gpt-none', 'gpt-soon', 'gpt-weird']);
  });

  it('sorts newest first, with the id as a tie-break, without changing the input', () => {
    const input = [raw('gpt-b', 5), raw('gpt-new', 9), raw('gpt-a', 5), raw('gpt-old', 1)];
    expect(selectChatModels(input, NOW).map((m) => m.id)).toEqual(['gpt-new', 'gpt-a', 'gpt-b', 'gpt-old']);
    expect(input.map((m) => m.id)).toEqual(['gpt-b', 'gpt-new', 'gpt-a', 'gpt-old']);
  });
});

describe('listModels over HTTP', () => {
  let server: AiServer;
  beforeEach(async () => {
    server = await startAiServer();
  });
  afterEach(async () => {
    await server.close();
  });

  it('OpenAI: filters the mixed list and sorts newest first', async () => {
    const data = [
      { id: 'text-embedding-3-small', object: 'model', created: 50, owned_by: 'x' },
      { id: 'gpt-6.2-sol', object: 'model', created: 300, owned_by: 'x' },
      { id: 'gpt-4o-audio-preview', object: 'model', created: 400, owned_by: 'x' },
      { id: 'gpt-5', object: 'model', created: 200, owned_by: 'x' },
      { id: 'o3', object: 'model', created: 250, owned_by: 'x', shutdown_date: '2020-01-01' },
    ];
    server.script(openaiDialect.modelsRoute, (ctx) => ctx.json(200, { object: 'list', data }));
    const models = await openaiDialect.create(server).listModels(new AbortController().signal);
    expect(models).toEqual([
      { id: 'gpt-6.2-sol', name: 'gpt-6.2-sol', contextWindow: null, maxOutputTokens: null },
      { id: 'gpt-5', name: 'gpt-5', contextWindow: null, maxOutputTokens: null },
    ]);
    expect(server.requests(openaiDialect.modelsRoute)[0]?.headers.authorization).toMatch(/^Bearer sk-test-/);
  });

  it('Anthropic: pages through everything, drops retired models, maps names and limits, newest first', async () => {
    const info = (id: string, created_at: string, extra: Record<string, unknown> = {}) => ({
      type: 'model',
      id,
      display_name: `Name of ${id}`,
      created_at,
      lifecycle: 'active',
      max_input_tokens: 200000,
      max_tokens: 64000,
      ...extra,
    });
    server.script(
      anthropicDialect.modelsRoute,
      (ctx) =>
        ctx.json(200, {
          data: [
            info('claude-old', '2025-01-01T00:00:00Z'),
            info('claude-retired', '2026-06-01T00:00:00Z', { lifecycle: 'retired' }),
          ],
          has_more: true,
          first_id: 'claude-old',
          last_id: 'claude-retired',
        }),
      (ctx) =>
        ctx.json(200, {
          data: [
            info('claude-new', '2026-11-01T00:00:00Z'),
            info('claude-deprecated', '2026-02-01T00:00:00Z', {
              lifecycle: 'deprecated',
              max_input_tokens: null,
              max_tokens: null,
              display_name: '',
            }),
          ],
          has_more: false,
          first_id: 'claude-new',
          last_id: 'claude-deprecated',
        }),
    );
    const models = await anthropicDialect.create(server).listModels(new AbortController().signal);
    expect(models.map((m) => m.id)).toEqual(['claude-new', 'claude-deprecated', 'claude-old']);
    expect(models[0]).toEqual({
      id: 'claude-new',
      name: 'Name of claude-new',
      contextWindow: 200000,
      maxOutputTokens: 64000,
    });
    expect(models[1]).toEqual({
      id: 'claude-deprecated',
      name: 'claude-deprecated',
      contextWindow: null,
      maxOutputTokens: null,
    });
    expect(server.requests(anthropicDialect.modelsRoute)).toHaveLength(2);
  });

  it.each([openaiDialect, anthropicDialect])(
    '$id: a failure is an AppFailure, and an abort is cancelled',
    async (d) => {
      server.script(d.modelsRoute, (ctx) =>
        ctx.json(401, d.errorBody({ type: 'authentication_error', code: 'invalid_api_key' }), {
          'x-should-retry': 'false',
        }),
      );
      const error = await d
        .create(server)
        .listModels(new AbortController().signal)
        .catch((e: unknown) => e);
      expect((error as AppFailure).error.code).toBe('invalid_key');

      const controller = new AbortController();
      controller.abort();
      const aborted = await d
        .create(server)
        .listModels(controller.signal)
        .catch((e: unknown) => e);
      expect((aborted as AppFailure).error.code).toBe('cancelled');
    },
  );
});
