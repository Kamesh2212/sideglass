import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { noteProblem } from '../../src/renderer/components/KnowledgeSettings';
import { UsedDocuments } from '../../src/renderer/components/UsedDocuments';
import { DELETED_DOCUMENT, sizeLabel, usedDocuments } from '../../src/renderer/lib/knowledge-refs';
import { useKnowledgeStore } from '../../src/renderer/stores/knowledge-store';
import { fail, ok } from '../../src/shared/errors';
import { knowledgeProblemText, MAX_NOTE_CHARS, type KnowledgeItem } from '../../src/shared/knowledge';

const item = (id: string, over: Partial<KnowledgeItem> = {}): KnowledgeItem => ({
  id,
  title: `Title ${id}`,
  unreadable: false,
  sourceType: 'note',
  fileName: null,
  charCount: 1234,
  chunkCount: 2,
  status: 'ready',
  errorCode: null,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

describe('usedDocuments', () => {
  it('names each document by its title, in the order of the references', () => {
    expect(usedDocuments(['b', 'a'], [item('a'), item('b')])).toEqual(['Title b', 'Title a']);
  });
  it('says "deleted document" for an item that is gone', () => {
    expect(usedDocuments(['a', 'gone'], [item('a')])).toEqual(['Title a', DELETED_DOCUMENT]);
    expect(DELETED_DOCUMENT).toBe('deleted document');
  });
  it('names an item whose title cannot be read', () => {
    expect(usedDocuments(['a'], [item('a', { title: null, unreadable: true })])).toEqual(['unreadable document']);
  });
});

describe('labels', () => {
  it('sizeLabel counts characters and parts', () => {
    expect(sizeLabel({ charCount: 1234, chunkCount: 2 })).toBe('1,234 characters · 2 parts');
    expect(sizeLabel({ charCount: 5, chunkCount: 1 })).toBe('5 characters · 1 part');
    expect(sizeLabel({ charCount: 0, chunkCount: 0 })).toBe('no text');
  });
  it('every non-ready status has a fixed explanation', () => {
    expect(knowledgeProblemText('ready', null)).toBeNull();
    expect(knowledgeProblemText('no_text', null)).toMatch(/Scanned/);
    expect(knowledgeProblemText('failed', 'knowledge_unsupported')).toMatch(/not supported/);
    expect(knowledgeProblemText('failed', 'knowledge_too_large')).toMatch(/20 MB/);
    expect(knowledgeProblemText('failed', 'knowledge_limit')).toMatch(/full/);
    expect(knowledgeProblemText('failed', 'timeout')).toMatch(/too long/);
    expect(knowledgeProblemText('failed', 'knowledge_unreadable')).toMatch(/could not be read/);
  });
  it('noteProblem checks the title and the text', () => {
    expect(noteProblem('T', 'text')).toBeNull();
    expect(noteProblem(' ', 'text')).toMatch(/title/);
    expect(noteProblem('T', ' \n')).toMatch(/text/);
    expect(noteProblem('T', 'x'.repeat(MAX_NOTE_CHARS + 1))).toMatch(/200,000/);
  });
});

describe('UsedDocuments', () => {
  beforeEach(() => useKnowledgeStore.setState({ items: [item('a')] }));
  it('shows "Used: <names>" (server rendering sees the empty store, so both are gone) and nothing without references', () => {
    const html = renderToStaticMarkup(
      createElement(UsedDocuments, { refs: ['a', 'x'], testId: 'answer-used' }),
    ).replaceAll('<!-- -->', '');
    expect(html).toContain('data-testid="answer-used"');
    expect(html).toContain('Used: deleted document, deleted document');
    expect(renderToStaticMarkup(createElement(UsedDocuments, { refs: [], testId: 'answer-used' }))).toBe('');
  });
});

describe('knowledge store', () => {
  const api = {
    list: vi.fn(),
    add: vi.fn(),
    addNote: vi.fn(),
    updateNote: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
    preview: vi.fn(),
    onChanged: vi.fn(),
  };
  beforeEach(() => {
    vi.resetAllMocks();
    (globalThis as unknown as { window: unknown }).window = { sideglass: { knowledge: api } };
    useKnowledgeStore.setState({ items: [], loaded: false, error: null, busy: false });
    api.list.mockResolvedValue(ok([item('a')]));
  });

  it('loads on init and reloads when main says the list changed', async () => {
    let changed: () => void = () => undefined;
    api.onChanged.mockImplementation((l: () => void) => ((changed = l), () => undefined));
    useKnowledgeStore.getState().init();
    await vi.waitFor(() => expect(useKnowledgeStore.getState().loaded).toBe(true));
    api.list.mockResolvedValue(ok([item('a'), item('b')]));
    changed();
    await vi.waitFor(() => expect(useKnowledgeStore.getState().items).toHaveLength(2));
  });

  it('shows the error of a list that cannot be read, such as a locked history, with no items', async () => {
    api.list.mockResolvedValue(fail('history_locked', 'Saved conversations are locked.'));
    await useKnowledgeStore.getState().reload();
    expect(useKnowledgeStore.getState()).toMatchObject({ items: [], error: 'Saved conversations are locked.' });
  });

  it('returns null and reloads after a change, or the error text without reloading', async () => {
    api.addNote.mockResolvedValue(ok(item('n')));
    expect(await useKnowledgeStore.getState().addNote('T', 'text')).toBeNull();
    expect(api.addNote).toHaveBeenCalledWith({ title: 'T', text: 'text' });
    expect(api.list).toHaveBeenCalledTimes(1);
    api.delete.mockResolvedValue(fail('not_found', 'That item does not exist.'));
    expect(await useKnowledgeStore.getState().remove('x')).toBe('That item does not exist.');
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('is busy while the files are added', async () => {
    let finish: (v: unknown) => void = () => undefined;
    api.add.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const pending = useKnowledgeStore.getState().add();
    expect(useKnowledgeStore.getState().busy).toBe(true);
    finish(ok({ items: [] }));
    expect(await pending).toBeNull();
    expect(useKnowledgeStore.getState().busy).toBe(false);
  });
});
