import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';

/** Writes UTF-8 text to a temporary file next to the target, then renames it, so a failure never leaves half a file. */
export async function writeTextFileAtomic(target: string, text: string): Promise<void> {
  const temp = `${target}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await writeFile(temp, text, { encoding: 'utf8', flag: 'wx' });
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}
