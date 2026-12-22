import { describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import type { Notes, NotesRecord, NotesState } from '../../src/shared/notes';
import { createNotesService } from '../../src/services/notes/notes-service';
import type { AIRequest } from '../../src/services/ai/types';
import type { NotesRepository } from '../../src/services/storage/notes-repository';
import type { SessionSegment } from '../../src/shared/sessions';

const NOTES: Notes = { summary: 'S', topics: [], decisions: [], actionItems: [], openQuestions: [], risks: [] };
const seg = (text: string): SessionSegment => ({
  id: 'g',
  sessionId: 's1',
  seq: 1,
  source: 'system',
  speaker: null,
  text,
  unreadable: false,
  startMs: 0,
  endMs: 1,
  createdAt: 0,
});

function setup(options: { segments?: SessionSegment[]; reply?: () => Promise<string> } = {}) {
  const records = new Map<string, NotesRecord>();
  const states: NotesState[] = [];
  const updates: NotesRecord[] = [];
  const failures: string[] = [];
  const requests: AIRequest[] = [];
  const base = (id: string, over: Partial<NotesRecord>): NotesRecord => ({
    sessionId: id,
    notes: null,
    draft: null,
    unreadable: false,
    promptVersion: 'summary@1',
    provider: 'openai',
    model: 'm',
    edited: false,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  });
  const repo: NotesRepository = {
    get: (id) => records.get(id) ?? null,
    save: (input) => {
      const r = base(input.sessionId, { notes: input.notes });
      records.set(input.sessionId, r);
      return r;
    },
    update: (id, patch) => {
      const r = { ...records.get(id)!, ...(patch.notes ? { notes: patch.notes } : {}), edited: true };
      records.set(id, r);
      return r;
    },
    setDraft: (id, draft) => {
      const r = { ...records.get(id)!, draft };
      records.set(id, r);
      return r;
    },
  };
  const service = createNotesService({
    repo,
    segments: () => options.segments ?? [seg('Hello there')],
    providers: {
      openai: {
        complete: async (request, signal) => {
          requests.push(request);
          const text = options.reply
            ? await Promise.race([
                options.reply(),
                new Promise<never>((_, reject) =>
                  signal.addEventListener('abort', () => reject(new AppFailure('cancelled', 'Stopped.'))),
                ),
              ])
            : JSON.stringify(NOTES);
          return { text, stopReason: 'end' };
        },
      },
      anthropic: {
        complete: async () => {
          throw new Error('wrong provider');
        },
      },
    },
    target: () => ({ provider: 'openai', model: 'm' }),
    emitState: (s) => states.push(s),
    emitUpdated: (r) => updates.push(r),
    onFailure: (_p, code) => failures.push(code),
  });
  return { service, records, states, updates, failures, requests };
}
const settle = () => new Promise<void>((r) => setTimeout(r, 5));

describe('notes service', () => {
  it('runs a job: running, saved, updated, idle', async () => {
    const t = setup();
    expect(t.service.generate('s1')).toMatchObject({ status: 'running', job: 'notes' });
    await settle();
    expect(t.updates).toHaveLength(1);
    expect(t.updates[0]!.notes).toEqual(NOTES);
    expect(t.states.at(-1)).toMatchObject({ status: 'idle' });
    expect(t.states[0]).toMatchObject({ status: 'running' });
  });

  it('refuses a second job for the same session', async () => {
    let release!: (text: string) => void;
    const t = setup({ reply: () => new Promise<string>((r) => (release = r)) });
    t.service.generate('s1');
    expect(() => t.service.generate('s1')).toThrow(
      expect.objectContaining({ error: expect.objectContaining({ code: 'busy' }) }),
    );
    release(JSON.stringify(NOTES));
    await settle();
    expect(() => t.service.generate('s1')).not.toThrow();
    await settle();
  });

  it('nothing to summarise is invalid_request and starts no job', () => {
    const t = setup({ segments: [] });
    expect(() => t.service.generate('s1')).toThrow(
      expect.objectContaining({ error: expect.objectContaining({ code: 'invalid_request' }) }),
    );
    expect(t.requests).toHaveLength(0);
  });

  it('stop aborts the job, saves nothing and ends idle', async () => {
    const t = setup({ reply: () => new Promise<string>(() => undefined) });
    t.service.generate('s1');
    expect(t.service.stop('s1')).toMatchObject({ status: 'idle' });
    await settle();
    expect(t.updates).toHaveLength(0);
    expect(t.records.size).toBe(0);
    expect(t.failures).toEqual([]);
    expect(t.states.at(-1)).toMatchObject({ status: 'idle' });
    expect(() => t.service.generate('s1')).not.toThrow();
  });

  it('a failing model ends the job as failed with the code only', async () => {
    const t = setup({ reply: async () => 'not json' });
    t.service.generate('s1');
    await settle();
    expect(t.states.at(-1)).toMatchObject({ status: 'failed', errorCode: 'summary_invalid_output' });
    expect(t.failures).toEqual(['summary_invalid_output']);
    expect(JSON.stringify(t.states)).not.toContain('Hello there');
  });

  it('abandon forgets the job: nothing is written or emitted afterwards', async () => {
    let release!: (text: string) => void;
    const t = setup({ reply: () => new Promise<string>((r) => (release = r)) });
    t.service.generate('s1');
    const before = t.states.length;
    t.service.abandon('s1');
    release(JSON.stringify(NOTES));
    await settle();
    expect(t.records.size).toBe(0);
    expect(t.updates).toHaveLength(0);
    expect(t.states).toHaveLength(before);
  });

  it('the draft needs notes, and is generated from them', async () => {
    const t = setup({ reply: async () => 'Hi all' });
    expect(() => t.service.draft('s1')).toThrow(
      expect.objectContaining({ error: expect.objectContaining({ code: 'not_found' }) }),
    );
    t.records.set('s1', {
      sessionId: 's1',
      notes: NOTES,
      draft: null,
      unreadable: false,
      promptVersion: 'summary@1',
      provider: 'openai',
      model: 'm',
      edited: false,
      createdAt: 1,
      updatedAt: 1,
    });
    t.service.draft('s1');
    await settle();
    expect(t.updates[0]!.draft).toBe('Hi all');
    expect(t.requests[0]!.messages[0]!.text).not.toContain('Hello there');
  });
});
