import { describe, expect, it } from 'vitest';
import { createFieldCipher, FieldCipherError, type FieldPlace } from '../../src/services/storage/field-cipher';

const key = new Uint8Array(32).fill(7);
const place: FieldPlace = { table: 'messages', column: 'content', rowId: 'm1', conversationId: 'c1' };

describe('field cipher', () => {
  const cipher = createFieldCipher(key);

  it('round-trips text, including empty and non-ASCII', () => {
    for (const text of ['', 'hello', 'héllo \u{1F600} 日本語']) {
      expect(cipher.decrypt(place, cipher.encrypt(place, text))).toBe(text);
    }
  });

  it('gives different bytes for the same text', () => {
    expect(Buffer.from(cipher.encrypt(place, 'same'))).not.toEqual(Buffer.from(cipher.encrypt(place, 'same')));
  });

  it('stores version, nonce, tag and ciphertext', () => {
    const bytes = cipher.encrypt(place, 'abc');
    expect(bytes[0]).toBe(1);
    expect(bytes.length).toBe(1 + 12 + 16 + 3);
  });

  it('refuses a key that is not 32 bytes', () => {
    expect(() => createFieldCipher(new Uint8Array(31))).toThrow();
    expect(() => createFieldCipher(new Uint8Array(33))).toThrow();
  });

  it('fails when any part is changed, or the value is shortened', () => {
    const bytes = cipher.encrypt(place, 'secret text');
    for (const index of [0, 1, 12, 13, 28, 29, bytes.length - 1]) {
      const copy = Uint8Array.from(bytes);
      copy[index] = copy[index]! ^ 1;
      expect(() => cipher.decrypt(place, copy)).toThrow(FieldCipherError);
    }
    expect(() => cipher.decrypt(place, bytes.slice(0, bytes.length - 1))).toThrow(FieldCipherError);
    expect(() => cipher.decrypt(place, bytes.slice(0, 20))).toThrow(FieldCipherError);
    expect(() => cipher.decrypt(place, new Uint8Array(0))).toThrow(FieldCipherError);
  });

  it('fails in any other place, or with another key', () => {
    const bytes = cipher.encrypt(place, 'x');
    const others: FieldPlace[] = [
      { ...place, table: 'conversations' },
      { ...place, column: 'title' },
      { ...place, rowId: 'm2' },
      { ...place, conversationId: 'c2' },
      { table: 'messages', column: 'content', rowId: 'm1' },
    ];
    for (const other of others) expect(() => cipher.decrypt(other, bytes)).toThrow(FieldCipherError);
    expect(() => createFieldCipher(new Uint8Array(32).fill(8)).decrypt(place, bytes)).toThrow(FieldCipherError);
  });

  it('cannot give the same associated data for two places', () => {
    const a = cipher.encrypt({ table: 'ab', column: 'c', rowId: 'd' }, 't');
    expect(() => cipher.decrypt({ table: 'a', column: 'bc', rowId: 'd' }, a)).toThrow(FieldCipherError);
    const b = cipher.encrypt({ table: 't', column: 'c', rowId: 'r', conversationId: '' }, 't');
    expect(() => cipher.decrypt({ table: 't', column: 'c', rowId: 'r' }, b)).toThrow(FieldCipherError);
  });

  it('throws one fixed error without the content', () => {
    const marker = 'LEAK-MARKER-123';
    const bytes = cipher.encrypt(place, marker);
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
    try {
      cipher.decrypt(place, bytes);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(FieldCipherError);
      expect(String((error as Error).message)).not.toContain(marker);
      expect((error as Error).cause).toBeUndefined();
    }
  });
});
