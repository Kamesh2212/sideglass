import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contract } from '../../src/shared/ipc';
import { AppFailure } from '../../src/shared/errors';
import { IDLE_RUNTIME, SessionsRenameRequestSchema } from '../../src/shared/sessions';
import { createSessionHandlers } from '../../src/main/ipc/session-handlers';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { createSessionRepository, type SessionRepository } from '../../src/services/storage/session-repository';
import type { SessionManager } from '../../src/services/sessions/session-manager';
import {
  formatOffset,
  formatSessionJson,
  formatSessionMarkdown,
  speakerLabel,
} from '../../src/services/sessions/export';

const field = createFieldCipher(new Uint8Array(32).fill(2));
let dir: string;
let db: DatabaseSync;
let repo: SessionRepository;
let n: number;
let locked: boolean;
let manager: { [K in keyof SessionManager]: ReturnType<typeof vi.fn> };
let changed: number;
let written: { path: string; text: string }[];
let chosen: string | null;

function handlers() {
  return createSessionHandlers({
    repo,
    manager: manager as unknown as SessionManager,
    ensureReady: () => {
      if (locked) throw new AppFailure('history_locked', 'locked');
    },
    chooseFile: async () => chosen,
    writeFile: async (p, text) => void written.push({ path: p, text }),
    onChanged: () => void changed++,
    now: () => new Date('2026-12-22T10:00:00Z'),
  });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-session-handlers-'));
  db = openDatabase(path.join(dir, 'test.db'));
  n = 0;
  locked = false;
  changed = 0;
  written = [];
  chosen = path.join(dir, 'out.md');
  repo = createSessionRepository({ db, cipher: () => field, now: () => 5000 + ++n, newId: () => `id${++n}` });
  manager = {
    start: vi.fn(async () => IDLE_RUNTIME),
    pause: vi.fn(async () => IDLE_RUNTIME),
    resume: vi.fn(async () => IDLE_RUNTIME),
    stop: vi.fn(async () => IDLE_RUNTIME),
    runtime: vi.fn(() => IDLE_RUNTIME),
    isActive: vi.fn(() => false),
    stopIfActive: vi.fn(async () => undefined),
    handleSegment: vi.fn(),
    sessionChanged: vi.fn(),
    sessionDeleted: vi.fn(),
  };
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const make = (title = 'Standup') => {
  const s = repo.sessions.create({ title, provider: 'openai', model: null, modeId: null });
  repo.segments.append(s.id, { source: 'microphone', speaker: null, text: 'Hello team', startMs: 1000, endMs: 2000 });
  repo.segments.append(s.id, { source: 'system', speaker: null, text: 'Hi', startMs: 65_000, endMs: 66_000 });
  repo.segments.append(s.id, { source: 'system', speaker: 'Ann', text: 'Notes', startMs: 3_700_000, endMs: 3_701_000 });
  return repo.sessions.setStatus(s.id, 'completed', 9000);
};

describe('session handlers', () => {
  it('list and get refuse while the history is locked', async () => {
    const s = make();
    locked = true;
    await expect(Promise.resolve().then(() => handlers()['sessions:list'](undefined))).rejects.toMatchObject({
      error: { code: 'history_locked' },
    });
    await expect(Promise.resolve().then(() => handlers()['sessions:get']({ id: s.id }))).rejects.toMatchObject({
      error: { code: 'history_locked' },
    });
  });

  it('get returns the session with its segments in order', async () => {
    const s = make();
    const result = await handlers()['sessions:get']({ id: s.id });
    expect(result.session.id).toBe(s.id);
    expect(result.segments.map((x) => x.text)).toEqual(['Hello team', 'Hi', 'Notes']);
  });

  it('rename tells the manager and the page; delete stops an active session first', async () => {
    const s = make();
    await handlers()['sessions:rename']({ id: s.id, title: 'Planning' });
    expect(manager.sessionChanged).toHaveBeenCalledOnce();
    expect(changed).toBe(1);

    manager.runtime.mockReturnValue({ ...IDLE_RUNTIME, state: 'listening', session: s });
    const order: string[] = [];
    manager.stopIfActive.mockImplementation(async () => void order.push(`stop:${repo.sessions.list().length}`));
    await handlers()['sessions:delete']({ id: s.id });
    expect(order).toEqual(['stop:1']); // still stored when the stop ran, gone afterwards
    expect(repo.sessions.list()).toEqual([]);
    expect(manager.sessionDeleted).toHaveBeenCalledWith(s.id);
  });

  it('delete of another session does not stop the active one; a missing one is not_found', async () => {
    const s = make();
    manager.runtime.mockReturnValue({ ...IDLE_RUNTIME, state: 'listening', session: { ...s, id: 'other' } });
    await handlers()['sessions:delete']({ id: s.id });
    expect(manager.stopIfActive).not.toHaveBeenCalled();
    await expect(Promise.resolve().then(() => handlers()['sessions:delete']({ id: 'nope' }))).rejects.toMatchObject({
      error: { code: 'not_found' },
    });
  });

  it('export writes Markdown or JSON, and a cancelled dialog writes nothing', async () => {
    const s = make();
    expect(await handlers()['sessions:export']({ id: s.id, format: 'markdown' })).toEqual({
      saved: true,
      path: chosen,
    });
    expect(written[0]!.text).toContain('**[00:01] You:** Hello team');
    await handlers()['sessions:export']({ id: s.id, format: 'json' });
    expect(JSON.parse(written[1]!.text)).toMatchObject({ format: 'sideglass-session', version: 1 });
    chosen = null;
    expect(await handlers()['sessions:export']({ id: s.id, format: 'json' })).toEqual({ saved: false, path: null });
    expect(written).toHaveLength(2);
  });

  it('every sessions channel is in the contract and rejects unknown keys and empty titles', () => {
    for (const channel of Object.keys(handlers())) expect(channel in contract).toBe(true);
    expect(SessionsRenameRequestSchema.safeParse({ id: 'a', title: '   ' }).success).toBe(false);
    expect(SessionsRenameRequestSchema.safeParse({ id: 'a', title: 'x'.repeat(201) }).success).toBe(false);
    expect(contract['sessions:get'].request.safeParse({ id: 'a', extra: 1 }).success).toBe(false);
    expect(contract['sessions:start'].request.safeParse({}).success).toBe(false);
  });
});

describe('session export format', () => {
  it('labels speakers and formats offsets', () => {
    expect(speakerLabel({ source: 'microphone', speaker: null })).toBe('You');
    expect(speakerLabel({ source: 'system', speaker: null })).toBe('Others');
    expect(speakerLabel({ source: 'system', speaker: 'Ann' })).toBe('Ann');
    expect([formatOffset(0), formatOffset(65_000), formatOffset(3_700_000)]).toEqual(['00:00', '01:05', '1:01:40']);
  });

  it('Markdown and JSON hold the transcript and nothing else', () => {
    const s = make('Weekly');
    const segments = repo.segments.list(s.id);
    const md = formatSessionMarkdown(s, segments);
    expect(md).toContain('# Weekly');
    expect(md).toContain('**[01:05] Others:** Hi');
    expect(md).toContain('**[1:01:40] Ann:** Notes');
    const json = JSON.parse(formatSessionJson(s, segments, new Date('2026-12-22T10:00:00Z')));
    expect(Object.keys(json).sort()).toEqual(['exportedAt', 'format', 'segments', 'session', 'version']);
    expect(json.segments[0]).toEqual({
      seq: 1,
      source: 'microphone',
      speaker: null,
      text: 'Hello team',
      startMs: 1000,
      endMs: 2000,
    });
  });
});
