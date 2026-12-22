import type { DatabaseSync } from 'node:sqlite';
import type { UsageModel, UsageReport, UsageWindow } from '../../shared/usage';
import { median } from './stats';

const DAY_MS = 24 * 60 * 60 * 1000;
const SAFE = /^[A-Za-z0-9._:/-]{1,200}$/;
const safe = (value: string | null, max: number): string =>
  value !== null && SAFE.test(value) ? value.slice(0, max) : 'unknown';

interface Row {
  provider: string | null;
  model: string | null;
  first_token_ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
}

function window(db: DatabaseSync, now: number, days: number): UsageWindow {
  const since = now - days * DAY_MS;
  // Live answers and chat replies that have ended; one that is still streaming is not a finished request.
  const rows = [
    ...(db
      .prepare(
        `SELECT provider, model, first_token_ms, input_tokens, output_tokens FROM ai_responses
         WHERE created_at >= ? AND status != 'streaming' AND provider IS NOT NULL`,
      )
      .all(since) as unknown as Row[]),
    ...(db
      .prepare(
        `SELECT provider, model, first_token_ms, input_tokens, output_tokens FROM messages
         WHERE created_at >= ? AND role = 'assistant' AND status != 'streaming' AND provider IS NOT NULL`,
      )
      .all(since) as unknown as Row[]),
  ];
  const groups = new Map<string, { provider: string; model: string; rows: Row[] }>();
  for (const row of rows) {
    const provider = safe(row.provider, 40);
    const model = safe(row.model, 200);
    const key = `${provider}\u0000${model}`;
    const group = groups.get(key) ?? { provider, model, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  const models: UsageModel[] = [...groups.values()]
    .map((g) => {
      const first = g.rows.map((r) => r.first_token_ms).filter((v): v is number => v !== null);
      const med = median(first);
      return {
        provider: g.provider,
        model: g.model,
        requests: g.rows.length,
        inputTokens: g.rows.reduce((sum, r) => sum + (r.input_tokens ?? 0), 0),
        outputTokens: g.rows.reduce((sum, r) => sum + (r.output_tokens ?? 0), 0),
        medianFirstTokenMs: med === null ? null : Math.round(med),
      };
    })
    .sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));

  const sessions = db
    .prepare('SELECT started_at, ended_at, transcription_p95_ms FROM sessions WHERE started_at >= ?')
    .all(since) as unknown as { started_at: number; ended_at: number | null; transcription_p95_ms: number | null }[];
  const ms = sessions.reduce((sum, s) => sum + (s.ended_at === null ? 0 : Math.max(0, s.ended_at - s.started_at)), 0);
  const p95s = sessions.map((s) => s.transcription_p95_ms).filter((v): v is number => v !== null);
  return {
    days,
    models,
    sessions: {
      count: sessions.length,
      minutes: Math.round(ms / 60_000),
      transcriptionP95Ms: p95s.length === 0 ? null : Math.max(...p95s),
    },
  };
}

/** The last 7 and 30 days, from the numbers already stored with each reply and session. */
export function collectUsage(db: DatabaseSync, now: number): UsageReport {
  return { last7: window(db, now, 7), last30: window(db, now, 30) };
}
