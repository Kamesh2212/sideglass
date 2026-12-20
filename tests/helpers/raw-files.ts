import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/** Needles for a text: UTF-8, UTF-16 and base64 of both, at all three alignments. */
export function needles(text: string): Buffer[] {
  const raw = [Buffer.from(text, 'utf8'), Buffer.from(text, 'utf16le')];
  const found: Buffer[] = [...raw];
  for (const bytes of raw) {
    for (const [offset, skip] of [
      [0, 0],
      [1, 2],
      [2, 3],
    ] as const) {
      const encoded = Buffer.concat([Buffer.alloc(offset), bytes]).toString('base64');
      found.push(Buffer.from(encoded.slice(skip, -2), 'latin1'));
    }
  }
  return found;
}

/** Every file under `dir` that holds the text in any of its forms. Run after the app has quit (or the database is closed), so nothing is locked. */
export async function filesContaining(dir: string, text: string): Promise<string[]> {
  const list = needles(text);
  const hits: string[] = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const data = await readFile(file);
    if (list.some((needle) => data.includes(needle))) hits.push(file);
  }
  return hits;
}
