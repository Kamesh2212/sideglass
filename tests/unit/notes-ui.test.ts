import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../../src/shared/errors';
import type { Notes, NotesRecord, NotesState } from '../../src/shared/notes';
import { formToNotes, notesToForm } from '../../src/renderer/lib/notes-form';
import { jobErrorText, useNotesStore } from '../../src/renderer/stores/notes-store';

const NOTES: Notes = {
  summary: 'S',
  topics: ['a'],
  decisions: [{ text: 'Go', quote: 'we go' }],
  actionItems: [{ text: 'Do', owner: 'Sam', due: null, explicit: true }],
  openQuestions: [],
  risks: ['r'],
};
const record = (over: Partial<NotesRecord> = {}): NotesRecord => ({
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
  ...over,
});

describe('notes form', () => {
  it('round-trips and keeps the quote of an unchanged decision', () => {
    expect(formToNotes(notesToForm(NOTES), NOTES)).toEqual(NOTES);
  });
  it('empty owner and date become null; blank lines and empty items are dropped; a changed decision loses its quote', () => {
    const form = notesToForm(NOTES);
    form.topics = 'a\n\n  b  \n';
    form.decisions = 'Go now';
    form.actionItems = [
      { text: 'Do', owner: '  ', due: '', explicit: true },
      { text: '  ', owner: 'x', due: 'y', explicit: true },
    ];
    const out = formToNotes(form, NOTES);
    expect(out.topics).toEqual(['a', 'b']);
    expect(out.decisions).toEqual([{ text: 'Go now', quote: null }]);
    expect(out.actionItems).toEqual([{ text: 'Do', owner: null, due: null, explicit: true }]);
  });
});

const handlers: { state?: (s: NotesState) => void; updated?: (r: NotesRecord) => void } = {};
const api = {
  get: vi.fn(),
  generate: vi.fn(),
  draft: vi.fn(),
  stop: vi.fn(),
  update: vi.fn(),
  onState: vi.fn((l: (s: NotesState) => void) => ((handlers.state = l), () => undefined)),
  onUpdated: vi.fn((l: (r: NotesRecord) => void) => ((handlers.updated = l), () => undefined)),
};
beforeEach(() => {
  for (const k of ['get', 'generate', 'draft', 'stop', 'update'] as const) api[k].mockReset();
  useNotesStore.setState({ records: {}, states: {}, errors: {} });
  (globalThis as unknown as { window: unknown }).window = { sideglass: { notes: api } };
});

describe('notes store', () => {
  it('follows state and updated events', () => {
    useNotesStore.getState().init();
    handlers.state!({ sessionId: 's1', job: 'notes', status: 'running', step: 1, steps: 3, errorCode: null });
    expect(useNotesStore.getState().states.s1).toMatchObject({ status: 'running', step: 1 });
    handlers.updated!(record());
    expect(useNotesStore.getState().records.s1?.notes?.summary).toBe('S');
  });
  it('keeps the error of a call that did not start a job, and clears it on the next try', async () => {
    api.generate.mockResolvedValueOnce(fail('invalid_request', 'There is nothing to summarise yet.'));
    expect(await useNotesStore.getState().generate('s1')).toBe(false);
    expect(useNotesStore.getState().errors.s1).toBe('There is nothing to summarise yet.');
    api.generate.mockResolvedValueOnce(
      ok({ sessionId: 's1', job: 'notes', status: 'running', step: 0, steps: 0, errorCode: null }),
    );
    expect(await useNotesStore.getState().generate('s1')).toBe(true);
    expect(useNotesStore.getState().errors.s1).toBe('');
  });
  it('saves edits and stores the record', async () => {
    api.update.mockResolvedValue(ok(record({ edited: true })));
    expect(await useNotesStore.getState().update('s1', { notes: NOTES })).toBe(true);
    expect(useNotesStore.getState().records.s1?.edited).toBe(true);
  });
  it('a failed job reads as fixed text for its code', () => {
    expect(
      jobErrorText({
        sessionId: 's1',
        job: 'notes',
        status: 'failed',
        step: 0,
        steps: 0,
        errorCode: 'summary_invalid_output',
      }),
    ).toContain('usable notes');
    expect(jobErrorText(undefined)).toBeNull();
  });
});
