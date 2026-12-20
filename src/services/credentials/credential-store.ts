import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { AppFailure } from '../../shared/errors';

/** Encryption supplied by the main process (`safeStorage`). Tests pass a fake that really transforms the text. */
export interface Cipher {
  isAvailable(): Promise<boolean>;
  encrypt(text: string): Promise<Uint8Array>;
  decrypt(bytes: Uint8Array): Promise<{ text: string; shouldReEncrypt: boolean }>;
}

/** The file operations the store needs, so tests can make them fail. */
export interface FileOps {
  /** Resolves with the text, or rejects with an error that has `code` (such as `ENOENT`). */
  readText(file: string): Promise<string>;
  /** Writes the whole file and flushes it to disk before resolving. */
  writeSynced(file: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Removes a file; a missing file is not an error. */
  remove(file: string): Promise<void>;
}

export const realFileOps: FileOps = {
  readText: (file) => fs.readFile(file, 'utf8'),
  async writeSynced(file, data) {
    const handle = await fs.open(file, 'w');
    try {
      await handle.writeFile(data, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  rename: (from, to) => fs.rename(from, to),
  async remove(file) {
    await fs.rm(file, { force: true });
  },
};

export type SecretState = 'missing' | 'set' | 'unreadable';
export type StorageState = 'ok' | 'unavailable' | 'damaged';

export interface CredentialStore {
  /** For the main process only. Nothing that can reach the renderer may call it. Null when there is no such secret. */
  getSecret(name: string): Promise<string | null>;
  setSecret(name: string, text: string): Promise<void>;
  deleteSecret(name: string): Promise<void>;
  inspect(name: string): Promise<SecretState>;
  storageState(): Promise<StorageState>;
  /** Keeps the damaged file under a new name and starts empty. Does nothing if the file is fine. */
  resetDamaged(): Promise<void>;
}

export interface CredentialStoreOptions {
  filePath: string;
  cipher: Cipher;
  now: () => number;
  fileOps?: FileOps;
  /** Pause between rename retries; tests make it instant. */
  sleep?: (ms: number) => Promise<void>;
}

const FileSchema = z.object({ version: z.number().int(), secrets: z.record(z.string(), z.string()) });
const FILE_VERSION = 1;
const RENAME_ATTEMPTS = 5;
const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

// Fixed texts: never a key, part of one, or a library's error text.
const DAMAGED = 'The saved keys file is damaged. Nothing was changed.';
const UNAVAILABLE = 'Windows encryption is not available, so keys cannot be saved.';
const STORAGE = 'The saved keys file could not be read or written.';
const ENCRYPT = 'The key could not be encrypted, so it was not saved.';
const UNREADABLE = 'The saved key cannot be read. Enter it again.';

type Loaded = { kind: 'ok'; secrets: Record<string, string> } | { kind: 'damaged' };

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;
}

export function createCredentialStore(options: CredentialStoreOptions): CredentialStore {
  const { filePath, cipher, now } = options;
  const ops = options.fileOps ?? realFileOps;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const tmpPath = `${filePath}.tmp`;
  let loaded: Loaded | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  /** One queue: calls never interleave. A failure does not stop later calls. */
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task, task);
    queue = result.catch(() => undefined);
    return result;
  }

  async function load(): Promise<Loaded> {
    if (loaded) return loaded;
    try {
      await ops.remove(tmpPath); // a leftover from an interrupted write
    } catch {
      // Not important enough to stop; the next write replaces it anyway.
    }
    let text: string;
    try {
      text = await ops.readText(filePath);
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        loaded = { kind: 'ok', secrets: {} };
        return loaded;
      }
      // A locked or unreadable file is not an empty store. Not remembered, so the next call tries again.
      throw new AppFailure('storage_failed', STORAGE, true);
    }
    let parsed: z.infer<typeof FileSchema> | null = null;
    try {
      const result = FileSchema.safeParse(JSON.parse(text));
      if (result.success && result.data.version === FILE_VERSION) parsed = result.data;
    } catch {
      // Bad JSON stays null.
    }
    loaded = parsed ? { kind: 'ok', secrets: { ...parsed.secrets } } : { kind: 'damaged' };
    return loaded;
  }

  async function loadWritable(): Promise<Record<string, string>> {
    const state = await load();
    if (state.kind === 'damaged') throw new AppFailure('credentials_damaged', DAMAGED);
    return state.secrets;
  }

  async function renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await ops.rename(from, to);
        return;
      } catch (error) {
        const code = errorCode(error);
        if (attempt >= RENAME_ATTEMPTS || code === undefined || !RETRY_CODES.has(code)) throw error;
        await sleep(25 * attempt);
      }
    }
  }

  /** Writes the new content atomically; memory changes only after the rename succeeds. */
  async function commit(secrets: Record<string, string>): Promise<void> {
    const data = JSON.stringify({ version: FILE_VERSION, secrets }, null, 2);
    try {
      await ops.writeSynced(tmpPath, data);
      await renameWithRetry(tmpPath, filePath);
    } catch {
      try {
        await ops.remove(tmpPath);
      } catch {
        // Cleaned up at the next start.
      }
      throw new AppFailure('storage_failed', STORAGE, true);
    }
    loaded = { kind: 'ok', secrets };
  }

  const toBytes = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'));

  /** Decrypts one entry. Null when it cannot be decrypted. Re-encrypts when asked; a failure there is ignored. */
  async function decryptEntry(name: string, secrets: Record<string, string>): Promise<string | null> {
    const stored = secrets[name];
    if (stored === undefined) return null;
    let result: { text: string; shouldReEncrypt: boolean };
    try {
      result = await cipher.decrypt(toBytes(stored));
    } catch {
      return null;
    }
    if (result.shouldReEncrypt) {
      try {
        const bytes = await cipher.encrypt(result.text);
        await commit({ ...secrets, [name]: Buffer.from(bytes).toString('base64') });
      } catch {
        // Still return the key.
      }
    }
    return result.text;
  }

  return {
    getSecret: (name) =>
      enqueue(async () => {
        const secrets = await loadWritableOrEmpty();
        if (!(name in secrets)) return null;
        const text = await decryptEntry(name, secrets);
        if (text === null) throw new AppFailure('missing_key', UNREADABLE);
        return text;
      }),

    setSecret: (name, text) =>
      enqueue(async () => {
        const secrets = await loadWritable();
        if (!(await cipher.isAvailable().catch(() => false)))
          throw new AppFailure('encryption_unavailable', UNAVAILABLE);
        let bytes: Uint8Array;
        try {
          bytes = await cipher.encrypt(text);
        } catch {
          throw new AppFailure('encryption_unavailable', ENCRYPT);
        }
        await commit({ ...secrets, [name]: Buffer.from(bytes).toString('base64') });
      }),

    deleteSecret: (name) =>
      enqueue(async () => {
        const secrets = await loadWritable();
        if (!(name in secrets)) return;
        const { [name]: _removed, ...rest } = secrets;
        void _removed;
        await commit(rest);
      }),

    inspect: (name) =>
      enqueue(async () => {
        const secrets = await loadWritableOrEmpty();
        if (!(name in secrets)) return 'missing';
        return (await decryptEntry(name, secrets)) === null ? 'unreadable' : 'set';
      }),

    storageState: () =>
      enqueue(async () => {
        if ((await load()).kind === 'damaged') return 'damaged';
        return (await cipher.isAvailable().catch(() => false)) ? 'ok' : 'unavailable';
      }),

    resetDamaged: () =>
      enqueue(async () => {
        if ((await load()).kind !== 'damaged') return;
        const kept = path.join(path.dirname(filePath), `credentials.damaged-${now()}.json`);
        try {
          await renameWithRetry(filePath, kept);
        } catch {
          throw new AppFailure('storage_failed', STORAGE, true);
        }
        loaded = { kind: 'ok', secrets: {} };
      }),
  };

  /** Reads of a damaged store see nothing; writes are refused by `loadWritable`. */
  async function loadWritableOrEmpty(): Promise<Record<string, string>> {
    const state = await load();
    return state.kind === 'ok' ? state.secrets : {};
  }
}
