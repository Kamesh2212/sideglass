import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher, type FieldCipher } from '../../src/services/storage/field-cipher';
import {
  createKnowledgeRepository,
  type KnowledgeRepository,
  type NewKnowledgeItem,
} from '../../src/services/storage/knowledge-repository';
import { filesContaining } from '../helpers/raw-files';

const TITLE = 'TITLE-QUOKKA-4411-heron';
const BODY = 'BODY-OTTER-7733-lemur';
const FILE = 'FILE-WALRUS-2290.pdf';

let dir: string;
let db: DatabaseSync;
let repo: KnowledgeRepository;
let key = 3;
let n = 0;
let cipherNow: FieldCipher | null;
const cipher = (): FieldCipher => {
  if (!cipherNow) throw new AppFailure('history_locked', 'locked');
  return cipherNow;
};

const item = (over: Partial<NewKnowledgeItem> = {}): NewKnowledgeItem => ({
  title: TITLE,
  sourceType: 'pdf',
  fileName: FILE,
  body: null,
  charCount: 20,
  status: 'ready',
  errorCode: null,
  chunks: [`${BODY} first`, 'second chunk'],
  ...over,
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-kb-'));
  db = openDatabase(path.join(dir, 'test.db'));
  n = 0;
  key = 3;
  cipherNow = createFieldCipher(new Uint8Array(32).fill(key));
  repo = createKnowledgeRepository({ db, cipher, now: () => 1000 + ++n, newId: () => `id${++n}` });
});
afterEach(() => {
  try {
    db.close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
});

describe('knowledge repository', () => {
  it('adds an item and reads it back, with its chunk count', () => {
    const added = repo.add(item());
    expect(added).toMatchObject({
      title: TITLE,
      fileName: FILE,
      sourceType: 'pdf',
      status: 'ready',
      chunkCount: 2,
      charCount: 20,
      unreadable: false,
      errorCode: null,
    });
    expect(repo.list()).toEqual([added]);
    expect(repo.get(added.id)).toEqual(added);
    expect(repo.preview(added.id)).toEqual({ preview: `${BODY} first`, note: null });
  });

  it('keeps title, file name, body and chunks encrypted in the file', async () => {
    repo.add(item());
    repo.add(item({ title: 'a note', sourceType: 'note', fileName: null, body: BODY, chunks: [BODY] }));
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
    for (const marker of [TITLE, BODY, FILE]) expect(await filesContaining(dir, marker)).toEqual([]);
    db = openDatabase(path.join(dir, 'test.db'));
  });

  it('stores failed and text-less items without chunks, and leaves them out of the search chunks', () => {
    const failed = repo.add(item({ status: 'failed', errorCode: 'knowledge_unreadable', chunks: [], charCount: 0 }));
    const empty = repo.add(item({ status: 'no_text', chunks: [], charCount: 0 }));
    repo.add(item({ title: 'good' }));
    expect(failed).toMatchObject({ status: 'failed', errorCode: 'knowledge_unreadable', chunkCount: 0 });
    expect(empty.status).toBe('no_text');
    expect(repo.chunks().map((c) => c.title)).toEqual(['good', 'good']);
  });

  it('returns the chunks in order with the title of their item', () => {
    repo.add(item({ title: 'one', chunks: ['a', 'b'] }));
    repo.add(item({ title: 'two', chunks: ['c'] }));
    expect(repo.chunks().map((c) => `${c.title}:${c.idx}:${c.text}`)).toEqual(['one:0:a', 'one:1:b', 'two:0:c']);
  });

  it('deletes an item with its chunks, and reports a missing one', () => {
    const a = repo.add(item());
    repo.delete(a.id);
    expect(repo.list()).toEqual([]);
    expect((db.prepare('SELECT COUNT(*) AS n FROM knowledge_chunks').get() as { n: number }).n).toBe(0);
    expect(() => repo.delete(a.id)).toThrow(AppFailure);
  });

  it('deletes everything without needing a key', () => {
    repo.add(item());
    repo.add(item());
    cipherNow = null;
    expect(repo.deleteAll()).toBe(2);
    expect(repo.totals()).toEqual({ items: 0, chars: 0 });
  });

  it('renames, and refuses an unknown id', () => {
    const a = repo.add(item());
    expect(repo.rename(a.id, 'New name').title).toBe('New name');
    expect(() => repo.rename('nope', 'x')).toThrow(AppFailure);
  });

  it('replaces the text of a note and its chunks, and refuses to edit a file', () => {
    const note = repo.add(item({ sourceType: 'note', fileName: null, body: 'old', chunks: ['old'], charCount: 3 }));
    const next = repo.replaceNote(note.id, {
      title: 'Newer',
      body: 'fresh text',
      charCount: 10,
      chunks: ['x', 'y', 'z'],
    });
    expect(next).toMatchObject({ title: 'Newer', charCount: 10, chunkCount: 3, status: 'ready' });
    expect(repo.preview(note.id)).toEqual({ preview: 'x', note: 'fresh text' });
    const file = repo.add(item());
    expect(() => repo.replaceNote(file.id, { title: 't', body: 'b', charCount: 1, chunks: ['b'] })).toThrow(AppFailure);
  });

  it('adds up items and characters of every item', () => {
    repo.add(item({ charCount: 10 }));
    repo.add(item({ status: 'failed', errorCode: 'knowledge_too_large', chunks: [], charCount: 0 }));
    expect(repo.totals()).toEqual({ items: 2, chars: 10 });
  });

  it('refuses to read or write while the history is locked, and shows unreadable titles for another key', () => {
    const a = repo.add(item());
    cipherNow = createFieldCipher(new Uint8Array(32).fill(9));
    expect(repo.list()).toEqual([expect.objectContaining({ id: a.id, title: null, unreadable: true })]);
    expect(repo.chunks()).toEqual([]);
    cipherNow = null;
    expect(() => repo.list()).toThrow(AppFailure);
    expect(() => repo.add(item())).toThrow(AppFailure);
  });

  it('keeps everything readable when it is re-encrypted with a new key, and drops what the old key could not read', () => {
    const a = repo.add(item());
    const b = repo.add(
      item({ title: 'second', sourceType: 'note', fileName: null, body: 'note body', chunks: ['n1'] }),
    );
    const snapshot = repo.snapshot();
    expect(snapshot.items).toHaveLength(2);
    const fresh = createFieldCipher(new Uint8Array(32).fill(7));
    repo.restore(snapshot, fresh);
    cipherNow = fresh;
    expect(repo.list().map((i) => i.title)).toEqual([TITLE, 'second']);
    expect(repo.preview(b.id)).toEqual({ preview: 'n1', note: 'note body' });
    expect(repo.preview(a.id).preview).toBe(`${BODY} first`);
  });

  it('removes items that were not in the snapshot when restoring', () => {
    const a = repo.add(item());
    repo.add(item({ title: 'lost' }));
    const snapshot = repo.snapshot();
    snapshot.items = snapshot.items.filter((i) => i.id === a.id);
    repo.restore(snapshot, cipher());
    expect(repo.list().map((i) => i.id)).toEqual([a.id]);
  });
});
