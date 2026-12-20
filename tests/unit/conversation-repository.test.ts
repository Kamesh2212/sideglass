import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppFailure } from '../../src/shared/errors';
import {
  createConversationRepository,
  type ConversationRepository,
} from '../../src/services/storage/conversation-repository';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher, type FieldCipher } from '../../src/services/storage/field-cipher';
import { filesContaining } from '../helpers/raw-files';

const MARKER = 'ZEBRA-MARKER-4417-quokka';
const key = new Uint8Array(32).fill(3);

let dir: string;
let db: DatabaseSync;
let repo: ConversationRepository;
let counter: number;
let clock: number;
let locked: boolean;
const field: FieldCipher = createFieldCipher(key);

function build(database: DatabaseSync): ConversationRepository {
  return createConversationRepository({
    db: database,
    cipher: () => {
      if (locked) throw new AppFailure('history_locked', 'locked');
      return field;
    },
    now: () => ++clock,
    newId: () => `id${++counter}`,
  });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sideglass-repo-'));
  db = openDatabase(path.join(dir, 'test.db'));
  counter = 0;
  clock = 1000;
  locked = false;
  repo = build(db);
});
afterEach(() => {
  try {
    db.close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
});

const newConversation = (title = 'Title') =>
  repo.conversations.create({ title, provider: 'anthropic', model: 'claude-opus-5-5' });
const say = (
  conversationId: string,
  text: string,
  role: 'user' | 'assistant' = 'user',
  status: 'complete' | 'streaming' = 'complete',
) => repo.messages.append(conversationId, { role, text, status, provider: null, model: null });
const rawMessage = (id: string) => db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Record<string, unknown>;
const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof AppFailure) return error.error.code;
    throw error;
  }
  return 'no error';
};

describe('AC1: nothing readable at rest', () => {
  it('finds the marker in no raw file, open or closed, and the control finds a plain one', async () => {
    const c = repo.conversations.create({ title: MARKER, provider: null, model: null });
    const m = say(c.id, MARKER, 'assistant', 'streaming');
    for (let i = 0; i < 50; i++) repo.messages.update(m.id, { text: `${MARKER} ${'x'.repeat(i)} ${MARKER}` });
    repo.messages.update(m.id, { status: 'complete' });
    expect(repo.messages.list(c.id)[0]!.text).toContain(MARKER);
    // The database is still open: the WAL and shared-memory files exist.
    expect(await filesContaining(dir, MARKER)).toEqual([]);
    db.close();
    expect(await filesContaining(dir, MARKER)).toEqual([]);

    // Control: a plain marker in a column is found, so the search itself works.
    const plain = openDatabase(path.join(dir, 'test.db'));
    plain.exec(`INSERT INTO settings (key, value, updated_at) VALUES ('control', '"${MARKER}"', 1)`);
    expect((await filesContaining(dir, MARKER)).length).toBeGreaterThan(0);
    plain.close();
  });

  it('stores titles and content as bytes that differ from the text', () => {
    const c = newConversation('plain title');
    const m = say(c.id, 'plain text');
    const rawTitle = (db.prepare('SELECT title FROM conversations WHERE id = ?').get(c.id) as { title: Uint8Array })
      .title;
    expect(Buffer.from(rawTitle).includes(Buffer.from('plain title'))).toBe(false);
    expect(Buffer.from(rawMessage(m.id).content as Uint8Array).includes(Buffer.from('plain text'))).toBe(false);
  });
});

describe('AC2: changed or moved values are reported, not shown', () => {
  function setup() {
    const a = newConversation('title A');
    const b = newConversation('title B');
    const a1 = say(a.id, 'content a1');
    const a2 = say(a.id, 'content a2');
    const b1 = say(b.id, 'content b1');
    return { a, b, a1, a2, b1 };
  }
  const setContent = (id: string, value: Uint8Array) =>
    db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(value, id);
  const setTitle = (id: string, value: Uint8Array) =>
    db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(value, id);
  const content = (id: string) => rawMessage(id).content as Uint8Array;
  const title = (id: string) =>
    (db.prepare('SELECT title FROM conversations WHERE id = ?').get(id) as { title: Uint8Array }).title;
  const texts = (id: string) => repo.messages.list(id).map((m) => m.text);

  it('reads cleanly before any change', () => {
    const { a, b } = setup();
    expect(texts(a.id)).toEqual(['content a1', 'content a2']);
    expect(repo.conversations.get(b.id).title).toBe('title B');
  });

  it.each([
    ['version', 0],
    ['nonce', 5],
    ['tag', 20],
    ['ciphertext', 30],
  ])('a flipped byte in the %s makes only that message unreadable', (_name, index) => {
    const { a, a1, a2 } = setup();
    const bytes = Uint8Array.from(content(a1.id));
    bytes[index] = bytes[index]! ^ 1;
    setContent(a1.id, bytes);
    const list = repo.messages.list(a.id);
    expect(list[0]).toMatchObject({ id: a1.id, text: null, unreadable: true });
    expect(list[1]).toMatchObject({ id: a2.id, text: 'content a2', unreadable: false });
  });

  it('a shortened value is unreadable', () => {
    const { a, a1 } = setup();
    setContent(a1.id, content(a1.id).slice(0, 10));
    expect(repo.messages.list(a.id)[0]).toMatchObject({ text: null, unreadable: true });
  });

  it('a flipped byte in a title makes only that title unreadable', () => {
    const { a, b } = setup();
    const bytes = Uint8Array.from(title(a.id));
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
    setTitle(a.id, bytes);
    expect(repo.conversations.get(a.id)).toMatchObject({ title: null, unreadable: true });
    expect(repo.conversations.get(b.id)).toMatchObject({ title: 'title B', unreadable: false });
    const list = repo.conversations.list();
    expect(list.map((c) => c.unreadable).sort()).toEqual([false, true]);
  });

  it('swapped contents are both unreadable', () => {
    const { a, a1, a2 } = setup();
    const one = content(a1.id);
    const two = content(a2.id);
    setContent(a1.id, two);
    setContent(a2.id, one);
    expect(repo.messages.list(a.id).map((m) => m.unreadable)).toEqual([true, true]);
  });

  it('swapped titles are both unreadable', () => {
    const { a, b } = setup();
    const ta = title(a.id);
    const tb = title(b.id);
    setTitle(a.id, tb);
    setTitle(b.id, ta);
    expect(repo.conversations.list().every((c) => c.unreadable)).toBe(true);
  });

  it('a title put in a content column, and a content put in a title, are unreadable', () => {
    const { a, b, a1, b1 } = setup();
    setContent(a1.id, title(a.id));
    setTitle(b.id, content(b1.id));
    expect(repo.messages.list(a.id)[0]!.unreadable).toBe(true);
    expect(repo.conversations.get(b.id).unreadable).toBe(true);
  });

  it('a message moved to another conversation is unreadable, and its old neighbours still read', () => {
    const { a, b, a1, a2 } = setup();
    db.prepare('UPDATE messages SET conversation_id = ?, seq = 9 WHERE id = ?').run(b.id, a1.id);
    expect(repo.messages.list(b.id).find((m) => m.id === a1.id)).toMatchObject({ text: null, unreadable: true });
    expect(repo.messages.list(a.id)).toMatchObject([{ id: a2.id, text: 'content a2' }]);
  });

  it('the same text twice gives different bytes', () => {
    const c = newConversation();
    const one = say(c.id, 'same');
    const two = say(c.id, 'same');
    expect(Buffer.from(content(one.id))).not.toEqual(Buffer.from(content(two.id)));
  });
});

describe('AC3: deleting, interrupted rows and seq', () => {
  it('deleting a conversation deletes its messages and nothing else', () => {
    const a = newConversation('a');
    const b = newConversation('b');
    say(a.id, '1');
    say(a.id, '2');
    say(b.id, '3');
    repo.conversations.delete(a.id);
    expect(count('messages')).toBe(1);
    expect(repo.conversations.list().map((c) => c.id)).toEqual([b.id]);
    expect(codeOf(() => repo.messages.list(a.id))).toBe('not_found');
  });

  it('failInterrupted changes only streaming rows and works while locked', () => {
    const c = newConversation();
    const done = say(c.id, 'done', 'assistant', 'complete');
    const live = say(c.id, 'live', 'assistant', 'streaming');
    const stopped = repo.messages.append(c.id, {
      role: 'assistant',
      text: 's',
      status: 'stopped',
      provider: null,
      model: null,
    });
    const before = [done.id, stopped.id].map((id) =>
      JSON.stringify(rawMessage(id), (_k, v) => (v instanceof Uint8Array ? [...v] : v)),
    );
    locked = true;
    expect(repo.failInterrupted()).toBe(1);
    locked = false;
    const rows = repo.messages.list(c.id);
    expect(rows.find((m) => m.id === live.id)).toMatchObject({
      status: 'failed',
      errorCode: 'interrupted',
      text: 'live',
    });
    const after = [done.id, stopped.id].map((id) =>
      JSON.stringify(rawMessage(id), (_k, v) => (v instanceof Uint8Array ? [...v] : v)),
    );
    expect(after).toEqual(before);
    expect(repo.failInterrupted()).toBe(0);
  });

  it('seq counts up, and a new message after removing the last one still gets a free seq', () => {
    const c = newConversation();
    const m1 = say(c.id, '1');
    const m2 = say(c.id, '2');
    expect([m1.seq, m2.seq]).toEqual([1, 2]);
    repo.messages.remove(m2.id);
    const m3 = say(c.id, '3');
    expect(m3.seq).toBe(2);
    repo.messages.remove(m1.id);
    expect(say(c.id, '4').seq).toBe(3);
    expect(repo.messages.list(c.id).map((m) => m.text)).toEqual(['3', '4']);
  });
});

describe('repository behaviour', () => {
  it('lists conversations newest first, and appending moves one to the top', () => {
    const a = newConversation('a');
    const b = newConversation('b');
    expect(repo.conversations.list().map((c) => c.id)).toEqual([b.id, a.id]);
    say(a.id, 'hi');
    expect(repo.conversations.list().map((c) => c.id)).toEqual([a.id, b.id]);
  });

  it('rename and setModel keep the data and the order', () => {
    const a = newConversation('a');
    const b = newConversation('b');
    repo.conversations.rename(a.id, 'new');
    repo.conversations.setModel(a.id, { provider: 'openai', model: 'gpt-6.2-sol' });
    expect(repo.conversations.get(a.id)).toMatchObject({ title: 'new', provider: 'openai', model: 'gpt-6.2-sol' });
    expect(repo.conversations.list().map((c) => c.id)).toEqual([b.id, a.id]);
  });

  it('update without text leaves the stored content bytes alone', () => {
    const c = newConversation();
    const m = say(c.id, 'keep me', 'assistant', 'streaming');
    const before = Buffer.from(rawMessage(m.id).content as Uint8Array);
    const updated = repo.messages.update(m.id, { status: 'failed', errorCode: 'network' });
    expect(updated).toMatchObject({ status: 'failed', errorCode: 'network', text: 'keep me' });
    expect(Buffer.from(rawMessage(m.id).content as Uint8Array)).toEqual(before);
  });

  it('an unknown id is not_found, and limits are enforced', () => {
    const c = newConversation();
    expect(codeOf(() => repo.conversations.get('nope'))).toBe('not_found');
    expect(codeOf(() => repo.conversations.rename('nope', 'x'))).toBe('not_found');
    expect(codeOf(() => repo.conversations.delete('nope'))).toBe('not_found');
    expect(codeOf(() => say('nope', 'x'))).toBe('not_found');
    expect(codeOf(() => repo.messages.update('nope', { status: 'failed' }))).toBe('not_found');
    expect(codeOf(() => repo.messages.remove('nope'))).toBe('not_found');
    expect(codeOf(() => repo.conversations.create({ title: 'x'.repeat(201), provider: null, model: null }))).toBe(
      'invalid_request',
    );
    expect(newConversation('x'.repeat(200)).title).toHaveLength(200);
    expect(codeOf(() => say(c.id, 'x'.repeat(1_000_001)))).toBe('invalid_request');
    expect(say(c.id, 'x'.repeat(1_000_000)).text).toHaveLength(1_000_000);
    expect(count('messages')).toBe(1);
  });

  it('while locked every call that needs the key fails and changes nothing', () => {
    const c = newConversation();
    const m = say(c.id, 'x');
    locked = true;
    const calls = [
      () => repo.conversations.create({ title: 't', provider: null, model: null }),
      () => repo.conversations.list(),
      () => repo.conversations.rename(c.id, 'n'),
      () => say(c.id, 'y'),
      () => repo.messages.update(m.id, { text: 'z' }),
      () => repo.messages.list(c.id),
    ];
    for (const call of calls) expect(codeOf(call)).toBe('history_locked');
    expect(count('conversations')).toBe(1);
    expect(count('messages')).toBe(1);
  });

  it('a database failure becomes a fixed storage_failed error without the text', () => {
    const c = newConversation();
    db.close();
    for (const call of [() => say(c.id, MARKER), () => repo.conversations.list()]) {
      try {
        call();
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(AppFailure);
        expect((error as AppFailure).error.code).toBe('storage_failed');
        expect((error as AppFailure).message).not.toContain(MARKER);
      }
    }
  });
});

describe('stop reason and atomic (issue 08)', () => {
  it('stores a stop reason; a new message has none; an unknown stored value reads as other', () => {
    const c = newConversation();
    const m = say(c.id, 'reply', 'assistant', 'streaming');
    expect(m.stopReason).toBeNull();
    expect(repo.messages.update(m.id, { status: 'complete', stopReason: 'length' }).stopReason).toBe('length');
    expect(repo.messages.update(m.id, { text: 'more' }).stopReason).toBe('length');
    db.prepare('UPDATE messages SET stop_reason = ? WHERE id = ?').run('from-the-future', m.id);
    expect(repo.messages.list(c.id)[0]?.stopReason).toBe('other');
    expect(repo.messages.update(m.id, { stopReason: null }).stopReason).toBeNull();
  });

  it('atomic keeps everything on success and nothing on a failure, also when nested', () => {
    const c = newConversation();
    const before = count('messages');
    const result = repo.atomic(() => {
      say(c.id, 'a');
      repo.atomic(() => say(c.id, 'b')); // nested: joins the outer transaction
      return 'done';
    });
    expect(result).toBe('done');
    expect(count('messages')).toBe(before + 2);
    expect(() =>
      repo.atomic(() => {
        say(c.id, 'c');
        repo.conversations.create({ title: 'x', provider: null, model: null });
        repo.messages.update('missing', { text: 'x' });
      }),
    ).toThrow();
    expect(count('messages')).toBe(before + 2);
    expect(count('conversations')).toBe(1);
    // and the next transaction works normally
    say(c.id, 'd');
    expect(count('messages')).toBe(before + 3);
  });
});
