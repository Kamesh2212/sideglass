import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { collectDiagnostics, type DiagnosticsSources } from '../../src/main/diagnostics';
import { createLogger, isLogLine, readRecentLog } from '../../src/main/log';
import { DiagnosticsReportSchema, formatDiagnostics } from '../../src/shared/diagnostics';

const idle = { state: 'idle', error: null, droppedFrames: 0, framesReceived: 0 } as const;
const stream = { state: 'idle', error: null, droppedFrames: 0 } as const;

const emptyWindow = (days: number) => ({
  days,
  models: [],
  sessions: { count: 0, minutes: 0, transcriptionP95Ms: null },
});

function sources(over: Partial<DiagnosticsSources> = {}): DiagnosticsSources {
  return {
    app: { version: '1.2.3', electron: '40.0.0', windowsBuild: 26300 },
    database: () => ({ schemaVersion: 12, sizeBytes: 20_480 }),
    history: () => ({ state: 'ready' }),
    keys: () =>
      Promise.resolve({
        storage: 'ok',
        providers: { openai: { state: 'set', last4: 'SECRET-LAST4' }, anthropic: { state: 'missing', last4: null } },
      }),
    modelListAt: (p) => (p === 'openai' ? 1_700_000_000_000 : null),
    audio: () => ({ microphone: idle, system: { ...idle, state: 'error', error: 'audio_device_lost' } }),
    transcription: () => ({ active: false, sessionId: 'session-id-xyz', microphone: stream, system: stream }),
    capture: () => ({
      requested: true,
      active: false,
      support: 'supported' as never,
      lastSelfTest: null,
    }),
    log: () => [],
    crashes: () => [],
    usage: () => ({ last7: emptyWindow(7), last30: emptyWindow(30) }),
    now: () => 1_700_000_100_000,
    ...over,
  };
}

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe('collectDiagnostics (AC5)', () => {
  it('gathers the listed fields and validates against the contract', async () => {
    const r = await collectDiagnostics(sources());
    expect(DiagnosticsReportSchema.safeParse(r).success).toBe(true);
    expect(r.database).toEqual({ state: 'ok', schemaVersion: 12, sizeKb: 20 });
    expect(r.providers.openai.keySet).toBe(true);
    expect(r.providers.anthropic.keySet).toBe(false);
    expect(r.audio.system.error).toBe('audio_device_lost');
    expect(r.capture).toEqual({ requested: true, active: false });
  });
  it('says locked when the history is locked, and error when the database cannot be read', async () => {
    const locked = await collectDiagnostics(sources({ history: () => ({ state: 'locked', reason: 'key_wrong' }) }));
    expect(locked.database.state).toBe('locked');
    expect(locked.history).toEqual({ state: 'locked', reason: 'key_wrong' });
    const broken = await collectDiagnostics(
      sources({
        database: () => {
          throw new Error('disk');
        },
      }),
    );
    expect(broken.database).toEqual({ state: 'error', schemaVersion: null, sizeKb: null });
  });
  it('holds no key, last four characters or session id, in the report or its text', async () => {
    const r = await collectDiagnostics(sources());
    const text = formatDiagnostics(r);
    for (const secret of ['SECRET-LAST4', 'session-id-xyz']) {
      expect(JSON.stringify(r)).not.toContain(secret);
      expect(text).not.toContain(secret);
    }
    expect(text).toContain('OpenAI key: yes');
    expect(text).toContain('Windows build: 26300');
  });
});

describe('readRecentLog (AC5, design 6)', () => {
  it('returns nothing for a missing file', () => {
    expect(readRecentLog(path.join(tmpdir(), 'sideglass-no-such-dir', 'x.log'))).toEqual([]);
  });
  it('keeps only lines the logger could have written, last 50, newest last, across a rotation', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'sideglass-log-'));
    const file = path.join(dir, 'sideglass.log');
    const logger = createLogger({ filePath: file, now: () => new Date('2026-12-22T10:00:00.000Z') });
    for (let i = 0; i < 60; i++) logger.warn('audio', `code_${i}`);
    writeFileSync(file, `${'garbage with MARKER-PROMPT text\n'}${readFileSync(file, 'utf8')}`);
    writeFileSync(`${file}.1`, '2026-12-22T09:00:00.000Z info app older\n');
    const lines = readRecentLog(file);
    expect(lines).toHaveLength(50);
    expect(lines.at(-1)).toBe('2026-12-22T10:00:00.000Z warn audio code_59');
    expect(lines.join('\n')).not.toContain('MARKER');
    expect(readRecentLog(file, 100).at(0)).toBe('2026-12-22T09:00:00.000Z info app older');
  });
  it('rejects lines with other fields or free text', () => {
    expect(isLogLine('2026-12-22T10:00:00.000Z info app start version=1.0.0 build=26300')).toBe(true);
    expect(isLogLine('2026-12-22T10:00:00.000Z info app start prompt=hello')).toBe(false);
    expect(isLogLine('2026-12-22T10:00:00.000Z info app start version=hello world')).toBe(false);
  });
});
