import { z } from 'zod';
import { UsageReportSchema, type UsageWindow } from './usage';

const SourceSchema = z.strictObject({ state: z.string().max(40), error: z.string().max(80).nullable() });

/**
 * What the diagnostics screen shows and "Copy diagnostics" copies. Numbers, states, codes and yes/no only: never a key,
 * a prompt, a reply, a title, a transcript or a document.
 */
export const DiagnosticsReportSchema = z.strictObject({
  generatedAt: z.number().int(),
  app: z.strictObject({ version: z.string().max(40), electron: z.string().max(40), windowsBuild: z.number().int() }),
  database: z.strictObject({
    state: z.enum(['ok', 'locked', 'error']),
    schemaVersion: z.number().int().nullable(),
    sizeKb: z.number().int().nullable(),
  }),
  history: z.strictObject({ state: z.enum(['ready', 'locked']), reason: z.string().max(80).nullable() }),
  providers: z.strictObject({
    openai: z.strictObject({ keySet: z.boolean(), modelListAt: z.number().int().nullable() }),
    anthropic: z.strictObject({ keySet: z.boolean(), modelListAt: z.number().int().nullable() }),
  }),
  audio: z.strictObject({ microphone: SourceSchema, system: SourceSchema }),
  transcription: z.strictObject({ active: z.boolean(), microphone: SourceSchema, system: SourceSchema }),
  capture: z.strictObject({ requested: z.boolean(), active: z.boolean() }),
  /** Issue 22: requests, tokens and latency of the last 7 and 30 days. Numbers and model ids only. */
  usage: UsageReportSchema,
  /** Issue 22: the last 10 lines of the local crash log (empty unless the user turned crash reports on). */
  crashes: z.array(z.string().max(300)).max(10),
  /** The last lines of the log, newest last. Codes only. */
  log: z.array(z.string().max(300)).max(50),
});
export type DiagnosticsReport = z.infer<typeof DiagnosticsReportSchema>;

export const DiagnosticsCopyResultSchema = z.strictObject({ text: z.string() });

const when = (at: number | null) => (at === null ? 'never' : new Date(at).toISOString());
const source = (s: { state: string; error: string | null }) => (s.error ? `${s.state} (${s.error})` : s.state);

function usageLines(label: string, w: UsageWindow): string[] {
  const lines = [
    `Usage, ${label}: ${w.sessions.count} sessions, ${w.sessions.minutes} min, transcription p95 ${w.sessions.transcriptionP95Ms ?? 'n/a'} ms`,
  ];
  for (const m of w.models)
    lines.push(
      `  ${m.provider} ${m.model}: ${m.requests} requests, ${m.inputTokens} input tokens, ${m.outputTokens} output tokens, median first token ${m.medianFirstTokenMs ?? 'n/a'} ms`,
    );
  return lines;
}

/** The plain text form, as copied. */
export function formatDiagnostics(r: DiagnosticsReport): string {
  const lines = [
    'Sideglass diagnostics',
    `Created: ${when(r.generatedAt)}`,
    `App version: ${r.app.version}`,
    `Electron: ${r.app.electron}`,
    `Windows build: ${r.app.windowsBuild}`,
    `Database: ${r.database.state}, schema version ${r.database.schemaVersion ?? 'unknown'}, ${r.database.sizeKb ?? 'unknown'} KB`,
    `History: ${r.history.state}${r.history.reason ? ` (${r.history.reason})` : ''}`,
    `OpenAI key: ${r.providers.openai.keySet ? 'yes' : 'no'}; model list fetched: ${when(r.providers.openai.modelListAt)}`,
    `Anthropic key: ${r.providers.anthropic.keySet ? 'yes' : 'no'}; model list fetched: ${when(r.providers.anthropic.modelListAt)}`,
    `Audio microphone: ${source(r.audio.microphone)}`,
    `Audio system: ${source(r.audio.system)}`,
    `Transcription: ${r.transcription.active ? 'active' : 'idle'}; microphone ${source(r.transcription.microphone)}; system ${source(r.transcription.system)}`,
    `Capture protection: requested ${r.capture.requested ? 'yes' : 'no'}, active ${r.capture.active ? 'yes' : 'no'}`,
    ...usageLines('last 7 days', r.usage.last7),
    ...usageLines('last 30 days', r.usage.last30),
    `Crash reports (last ${r.crashes.length}):`,
    ...(r.crashes.length > 0 ? r.crashes : ['(none)']),
    `Log (last ${r.log.length} lines):`,
    ...(r.log.length > 0 ? r.log : ['(empty)']),
  ];
  return lines.join('\n');
}
