import { describe, expect, it } from 'vitest';
import { formatSessionExport } from '../../src/services/sessions/export';
import type { NotesRecord } from '../../src/shared/notes';
import type { Session, SessionSegment } from '../../src/shared/sessions';

const session: Session = {
  id: 's1',
  title: 'Weekly',
  unreadable: false,
  status: 'completed',
  modeId: null,
  provider: null,
  model: null,
  startedAt: 1_000,
  endedAt: 9_000,
  createdAt: 1_000,
  updatedAt: 9_000,
};
const segments: SessionSegment[] = [
  {
    id: 'g1',
    sessionId: 's1',
    seq: 1,
    source: 'system',
    speaker: null,
    text: 'Ship it on Friday.',
    unreadable: false,
    startMs: 0,
    endMs: 2_000,
    createdAt: 0,
  },
];
const record: NotesRecord = {
  sessionId: 's1',
  notes: {
    summary: 'Ship on Friday.',
    topics: ['Release'],
    decisions: [{ text: 'Ship on Friday', quote: 'Ship it on Friday.' }],
    actionItems: [{ text: 'Tag the release', owner: null, due: 'Friday', explicit: false }],
    openQuestions: [],
    risks: ['Late tests'],
  },
  draft: 'Hi team, we ship Friday.',
  unreadable: false,
  promptVersion: 'summary@1',
  provider: 'openai',
  model: 'm',
  edited: true,
  createdAt: 1,
  updatedAt: 2,
};

describe('session export with notes (AC7)', () => {
  it('without notes the export is unchanged', () => {
    const md = formatSessionExport('markdown', session, segments, new Date(0), null);
    expect(md).not.toContain('Notes');
    expect(JSON.parse(formatSessionExport('json', session, segments, new Date(0), null))).not.toHaveProperty('notes');
  });
  it('markdown has the notes, the draft and then the transcript', () => {
    const md = formatSessionExport('markdown', session, segments, new Date(0), record);
    expect(md).toContain('## Notes');
    expect(md).toContain('### Decisions\n\n- Ship on Friday (“Ship it on Friday.”)');
    expect(md).toContain('- Tag the release (Owner: not stated · Due: Friday · inferred)');
    expect(md).toContain('### Follow-up draft\n\nHi team, we ship Friday.');
    expect(md.indexOf('## Notes')).toBeLessThan(md.indexOf('## Transcript'));
    expect(md.indexOf('## Transcript')).toBeLessThan(
      md.indexOf('Ship it on Friday.**') === -1 ? md.length : md.indexOf('**[00:00]'),
    );
  });
  it('json has a notes object with the draft', () => {
    const json = JSON.parse(formatSessionExport('json', session, segments, new Date(0), record));
    expect(json.notes).toMatchObject({
      summary: 'Ship on Friday.',
      followUpDraft: 'Hi team, we ship Friday.',
      edited: true,
    });
    expect(json.notes.actionItems[0]).toMatchObject({ owner: null, due: 'Friday', explicit: false });
    expect(json.segments).toHaveLength(1);
  });
});
