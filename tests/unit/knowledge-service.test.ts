import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { ParseBytes } from '../../src/services/knowledge/parser-host';
import { AppFailure } from '../../src/shared/errors';
import { MAX_KNOWLEDGE_CHARS, MAX_KNOWLEDGE_FILE_BYTES, MAX_KNOWLEDGE_ITEMS } from '../../src/shared/knowledge';
import { createKnowledgeService, type KnowledgeService } from '../../src/services/knowledge/knowledge-service';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { createKnowledgeRepository, type KnowledgeRepository } from '../../src/services/storage/knowledge-repository';

let dir: string;
let db: DatabaseSync;
let repo: KnowledgeRepository;
let service: KnowledgeService;
let parse: Mock<ParseBytes>;
let changed: number;
let n = 0;

const file = (name: string, content: string | Buffer): string => {
  const full = path.join(dir, 'files', name);
  writeFileSync(full, content);
  return full;
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-ks-'));
  mkdirSync(path.join(dir, 'files'));
  db = openDatabase(path.join(dir, 'test.db'));
  const cipher = createFieldCipher(new Uint8Array(32).fill(4));
  n = 0;
  repo = createKnowledgeRepository({ db, cipher: () => cipher, now: () => 1000 + ++n, newId: () => `id${++n}` });
  parse = vi.fn<ParseBytes>(async () => 'Text from the parser process.');
  changed = 0;
  service = createKnowledgeService({ repo, parse, onChanged: () => void changed++ });
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('addFiles', () => {
  it('reads txt and md in the main process and chunks them', async () => {
    const [txt, md] = await service.addFiles([
      file('Plan.txt', 'Quokkas live here.'),
      file('Notes.MD', '# Head\n\nBody text'),
    ]);
    expect(txt).toMatchObject({
      title: 'Plan',
      fileName: 'Plan.txt',
      sourceType: 'txt',
      status: 'ready',
      chunkCount: 1,
    });
    expect(md).toMatchObject({ title: 'Notes', sourceType: 'md', status: 'ready' });
    expect(parse).not.toHaveBeenCalled();
    expect(changed).toBe(1);
    expect(repo.preview(txt!.id).preview).toBe('Quokkas live here.');
  });

  it('sends pdf and docx to the parser process', async () => {
    const [pdf, docx] = await service.addFiles([file('a.pdf', 'x'), file('b.docx', 'y')]);
    expect(parse.mock.calls.map((c) => c[0])).toEqual(['pdf', 'docx']);
    expect(pdf).toMatchObject({ sourceType: 'pdf', status: 'ready' });
    expect(docx).toMatchObject({ sourceType: 'docx', status: 'ready' });
  });

  it('records a type that is not supported as a failed item, without reading it', async () => {
    const [item] = await service.addFiles([file('tool.exe', 'MZ')]);
    expect(item).toMatchObject({
      status: 'failed',
      errorCode: 'knowledge_unsupported',
      sourceType: 'other',
      chunkCount: 0,
    });
  });

  it('records an oversized file as failed without reading it', async () => {
    const big = file('big.txt', Buffer.alloc(MAX_KNOWLEDGE_FILE_BYTES + 1, 97));
    const [item] = await service.addFiles([big]);
    expect(item).toMatchObject({ status: 'failed', errorCode: 'knowledge_too_large' });
  });

  it('accepts a file of exactly the limit', async () => {
    const [item] = await service.addFiles([file('edge.txt', Buffer.alloc(MAX_KNOWLEDGE_FILE_BYTES, 97))]);
    // Too many characters in total for the 5 million limit, but not too large as a file.
    expect(item!.errorCode).not.toBe('knowledge_too_large');
  });

  it('records a text-less file as no_text', async () => {
    parse.mockResolvedValueOnce('');
    const [scanned, blank] = await service.addFiles([file('scan.pdf', 'x'), file('blank.txt', '  \n ')]);
    expect(scanned).toMatchObject({ status: 'no_text', errorCode: null, chunkCount: 0 });
    expect(blank).toMatchObject({ status: 'no_text' });
  });

  it('records a damaged file, a binary text file and a timeout with their codes', async () => {
    parse.mockRejectedValueOnce(new AppFailure('knowledge_unreadable', 'x'));
    parse.mockRejectedValueOnce(new AppFailure('timeout', 'x'));
    const items = await service.addFiles([
      file('broken.pdf', 'x'),
      file('slow.docx', 'x'),
      file('binary.txt', Buffer.from([1, 0, 2, 0])),
    ]);
    expect(items.map((i) => i.errorCode)).toEqual(['knowledge_unreadable', 'timeout', 'knowledge_unreadable']);
    expect(items.every((i) => i.status === 'failed')).toBe(true);
  });

  it('records a file that cannot be opened as failed', async () => {
    const [item] = await service.addFiles([path.join(dir, 'files', 'missing.txt')]);
    expect(item).toMatchObject({ status: 'failed', errorCode: 'knowledge_unreadable' });
  });

  it('refuses the whole batch when it would pass 200 items', async () => {
    for (let i = 0; i < MAX_KNOWLEDGE_ITEMS - 1; i++)
      repo.add({
        title: `t${i}`,
        sourceType: 'note',
        fileName: null,
        body: 'b',
        charCount: 1,
        status: 'ready',
        errorCode: null,
        chunks: ['b'],
      });
    await expect(service.addFiles([file('a.txt', 'one'), file('b.txt', 'two')])).rejects.toMatchObject({
      error: { code: 'knowledge_limit' },
    });
    expect(repo.totals().items).toBe(MAX_KNOWLEDGE_ITEMS - 1);
    await expect(service.addFiles([file('c.txt', 'three')])).resolves.toHaveLength(1);
  });

  it('records a file that would pass the character limit as failed', async () => {
    repo.add({
      title: 'big',
      sourceType: 'note',
      fileName: null,
      body: 'b',
      charCount: MAX_KNOWLEDGE_CHARS - 5,
      status: 'ready',
      errorCode: null,
      chunks: ['b'],
    });
    const [item] = await service.addFiles([file('more.txt', 'more than five characters')]);
    expect(item).toMatchObject({ status: 'failed', errorCode: 'knowledge_limit' });
  });

  it('does nothing for no paths', async () => {
    await expect(service.addFiles([])).resolves.toEqual([]);
    expect(changed).toBe(0);
  });

  it('handles two overlapping calls one after the other', async () => {
    const [a, b] = await Promise.all([
      service.addFiles([file('1.txt', 'one')]),
      service.addFiles([file('2.txt', 'two')]),
    ]);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(repo.totals().items).toBe(2);
  });
});

describe('notes', () => {
  it('adds a note, keeps its text for editing and re-chunks it on save', async () => {
    const note = await service.addNote({ title: 'My note', text: 'first version' });
    expect(note).toMatchObject({ sourceType: 'note', status: 'ready', fileName: null, charCount: 13 });
    expect(service.preview(note.id).note).toBe('first version');
    const next = await service.updateNote({ id: note.id, title: 'Renamed', text: 'second version of the note' });
    expect(next).toMatchObject({ title: 'Renamed', charCount: 26 });
    expect(service.preview(note.id)).toEqual({
      preview: 'second version of the note',
      note: 'second version of the note',
    });
  });

  it('refuses an empty note and editing a file', async () => {
    await expect(service.addNote({ title: 't', text: '  \n ' })).rejects.toMatchObject({
      error: { code: 'invalid_request' },
    });
    const [item] = await service.addFiles([file('a.txt', 'text')]);
    await expect(service.updateNote({ id: item!.id, title: 't', text: 'x' })).rejects.toMatchObject({
      error: { code: 'invalid_request' },
    });
  });

  it('refuses a note that would pass the limits', async () => {
    repo.add({
      title: 'big',
      sourceType: 'note',
      fileName: null,
      body: 'b',
      charCount: MAX_KNOWLEDGE_CHARS - 3,
      status: 'ready',
      errorCode: null,
      chunks: ['b'],
    });
    await expect(service.addNote({ title: 't', text: 'too long now' })).rejects.toMatchObject({
      error: { code: 'knowledge_limit' },
    });
  });
});

describe('rename and delete', () => {
  it('announces each change', async () => {
    const note = await service.addNote({ title: 'a', text: 'text' });
    const before = changed;
    service.rename(note.id, 'b');
    service.delete(note.id);
    expect(changed).toBe(before + 2);
    expect(service.list()).toEqual([]);
  });
});
