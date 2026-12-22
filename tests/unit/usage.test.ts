import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/services/storage/migrations';
import { collectUsage } from '../../src/services/metrics/usage';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = OFF');
  for (const m of MIGRATIONS) m.up(db);
  db.exec(
    `INSERT INTO conversations (id, title, provider, model, created_at, updated_at) VALUES ('c', x'00', NULL, NULL, 1, 1)`,
  );
  return db;
}
let n = 0;
const message = (
  db: DatabaseSync,
  o: {
    provider: string;
    model: string;
    daysAgo: number;
    first: number | null;
    inp: number | null;
    out: number | null;
    status?: string;
  },
) =>
  db
    .prepare(
      `INSERT INTO messages (id, conversation_id, seq, role, content, status, provider, model, first_token_ms, input_tokens, output_tokens, created_at)
       VALUES (?, 'c', ?, 'assistant', x'00', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(`m${++n}`, n, o.status ?? 'complete', o.provider, o.model, o.first, o.inp, o.out, NOW - o.daysAgo * DAY);

describe('collectUsage', () => {
  it('groups by provider and model, sums tokens, takes the median first token, and splits 7 and 30 days', () => {
    const db = setup();
    message(db, { provider: 'openai', model: 'gpt-x', daysAgo: 1, first: 100, inp: 10, out: 5 });
    message(db, { provider: 'openai', model: 'gpt-x', daysAgo: 2, first: 300, inp: 20, out: 6 });
    message(db, { provider: 'openai', model: 'gpt-x', daysAgo: 3, first: 200, inp: null, out: null });
    message(db, { provider: 'openai', model: 'gpt-x', daysAgo: 20, first: 900, inp: 1, out: 1 });
    message(db, { provider: 'anthropic', model: 'claude-y', daysAgo: 1, first: null, inp: 4, out: 4 });
    message(db, {
      provider: 'anthropic',
      model: 'claude-y',
      daysAgo: 1,
      first: 50,
      inp: 4,
      out: 4,
      status: 'streaming',
    });
    message(db, { provider: 'anthropic', model: 'claude-y', daysAgo: 40, first: 50, inp: 4, out: 4 });
    const usage = collectUsage(db, NOW);
    expect(usage.last7.models).toEqual([
      {
        provider: 'anthropic',
        model: 'claude-y',
        requests: 1,
        inputTokens: 4,
        outputTokens: 4,
        medianFirstTokenMs: null,
      },
      { provider: 'openai', model: 'gpt-x', requests: 3, inputTokens: 30, outputTokens: 11, medianFirstTokenMs: 200 },
    ]);
    expect(usage.last30.models.find((m) => m.model === 'gpt-x')).toMatchObject({ requests: 4, inputTokens: 31 });
    expect(usage.last30.models.find((m) => m.model === 'claude-y')?.requests).toBe(1);
  });

  it('counts sessions, minutes and the slowest transcription p95', () => {
    const db = setup();
    const add = (daysAgo: number, minutes: number, p95: number | null) =>
      db
        .prepare(
          `INSERT INTO sessions (id, title, status, started_at, ended_at, created_at, updated_at, transcription_p95_ms)
           VALUES (?, x'00', 'completed', ?, ?, 1, 1, ?)`,
        )
        .run(`s${++n}`, NOW - daysAgo * DAY, NOW - daysAgo * DAY + minutes * 60_000, p95);
    add(1, 30, 800);
    add(2, 15, 1500);
    add(3, 10, null);
    add(25, 60, 9000);
    const usage = collectUsage(db, NOW);
    expect(usage.last7.sessions).toEqual({ count: 3, minutes: 55, transcriptionP95Ms: 1500 });
    expect(usage.last30.sessions).toEqual({ count: 4, minutes: 115, transcriptionP95Ms: 9000 });
  });

  it('never lets an odd model id through as text', () => {
    const db = setup();
    message(db, { provider: 'openai', model: 'bad id with spaces <b>', daysAgo: 1, first: 1, inp: 1, out: 1 });
    expect(collectUsage(db, NOW).last7.models[0]!.model).toBe('unknown');
  });
});
