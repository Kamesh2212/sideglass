import mammoth from 'mammoth';
import { extractText } from 'unpdf';
import { normalizeText, UNREADABLE, type WorkerKind } from './parsers';

// Only the parser process imports this file: the libraries are large and must not load in the main process.

/** The text of every page, in order, separated by a blank line. A scanned PDF gives an empty string. */
export async function extractPdf(bytes: Uint8Array): Promise<string> {
  try {
    // A copy: pdf.js takes over the array it is given. The parser process ends after the file, so nothing is freed here.
    const { text } = await extractText(new Uint8Array(bytes), { mergePages: false });
    return normalizeText(text.join('\n\n'));
  } catch {
    throw UNREADABLE();
  }
}

/** The plain text of a Word document: paragraphs separated by a blank line. Images and formatting are dropped. */
export async function extractDocx(bytes: Uint8Array): Promise<string> {
  try {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return normalizeText(result.value);
  } catch {
    throw UNREADABLE();
  }
}

/** Runs in the parser process. */
export function extract(kind: WorkerKind, bytes: Uint8Array): Promise<string> {
  return kind === 'pdf' ? extractPdf(bytes) : extractDocx(bytes);
}
