import { createCipheriv, createDecipheriv, randomBytes as nodeRandomBytes } from 'node:crypto';

const VERSION = 0x01;
const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const HEADER_LENGTH = 1 + NONCE_LENGTH + TAG_LENGTH;

/** Where a value is stored. It is bound to the ciphertext, so a value cannot be moved to another place. */
export interface FieldPlace {
  table: string;
  column: string;
  rowId: string;
  /** For messages: the conversation the row belongs to. For transcript segments: the session. */
  conversationId?: string;
}

export interface FieldCipher {
  encrypt(place: FieldPlace, text: string): Uint8Array;
  /** Throws `FieldCipherError` when the bytes were changed, moved, or made with another key. */
  decrypt(place: FieldPlace, bytes: Uint8Array): string;
}

/** One fixed message: never content, a key, or the library's text. */
export class FieldCipherError extends Error {
  constructor() {
    super('The stored value could not be decrypted.');
    this.name = 'FieldCipherError';
  }
}

/** Length-prefixed parts: two different places can never give the same bytes. */
function associatedData(place: FieldPlace): Buffer {
  const parts = [place.table, place.column, place.rowId];
  // A flag keeps "no conversation" apart from an empty conversation id.
  const chunks: Buffer[] = [Buffer.from([place.conversationId === undefined ? 0 : 1])];
  if (place.conversationId !== undefined) parts.push(place.conversationId);
  for (const part of parts) {
    const bytes = Buffer.from(part, 'utf8');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    chunks.push(length, bytes);
  }
  return Buffer.concat(chunks);
}

export function createFieldCipher(
  key: Uint8Array,
  randomBytes: (n: number) => Uint8Array = nodeRandomBytes,
): FieldCipher {
  if (key.length !== KEY_LENGTH) throw new Error('The data key must be 32 bytes.');
  const keyCopy = Buffer.from(key);
  return {
    encrypt(place, text) {
      const nonce = Buffer.from(randomBytes(NONCE_LENGTH));
      const cipher = createCipheriv('aes-256-gcm', keyCopy, nonce, { authTagLength: TAG_LENGTH });
      cipher.setAAD(associatedData(place));
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([Buffer.from([VERSION]), nonce, cipher.getAuthTag(), body]);
    },
    decrypt(place, bytes) {
      try {
        if (bytes.length < HEADER_LENGTH || bytes[0] !== VERSION) throw new FieldCipherError();
        const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
        const nonce = buffer.subarray(1, 1 + NONCE_LENGTH);
        const tag = buffer.subarray(1 + NONCE_LENGTH, HEADER_LENGTH);
        const decipher = createDecipheriv('aes-256-gcm', keyCopy, nonce, { authTagLength: TAG_LENGTH });
        decipher.setAAD(associatedData(place));
        decipher.setAuthTag(tag);
        const body = Buffer.concat([decipher.update(buffer.subarray(HEADER_LENGTH)), decipher.final()]);
        return new TextDecoder('utf-8', { fatal: true }).decode(body);
      } catch {
        throw new FieldCipherError();
      }
    },
  };
}
