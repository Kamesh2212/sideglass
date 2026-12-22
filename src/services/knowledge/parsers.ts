import { AppFailure } from '../../shared/errors';
import type { KnowledgeSourceType } from '../../shared/knowledge';

/** The file types that can be added. Decided by the file extension. */
export type FileKind = Exclude<KnowledgeSourceType, 'note' | 'other'>;
/** The kinds that need a library and so run in the parser process. */
export type WorkerKind = 'pdf' | 'docx';

const EXTENSIONS: Record<string, FileKind> = {
  '.txt': 'txt',
  '.md': 'md',
  '.markdown': 'md',
  '.pdf': 'pdf',
  '.docx': 'docx',
};

export function kindOf(fileName: string): FileKind | null {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return null;
  return EXTENSIONS[fileName.slice(dot).toLowerCase()] ?? null;
}

export const UNREADABLE = () => new AppFailure('knowledge_unreadable', 'This file could not be read.');

/**
 * Line endings as `\n`, no control characters, no runs of blank lines, no trailing spaces. The text of a document
 * should chunk the same way whatever program wrote it.
 */
export function normalizeText(text: string): string {
  return (
    text
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

/** UTF-8, or UTF-16 when the file starts with a byte-order mark. A file with NUL bytes is binary, not text. */
export function decodeText(bytes: Uint8Array): string {
  const b = bytes;
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe)
    return normalizeText(new TextDecoder('utf-16le').decode(b.subarray(2)));
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff)
    return normalizeText(new TextDecoder('utf-16be').decode(b.subarray(2)));
  if (b.includes(0)) throw UNREADABLE();
  // `ignoreBOM: false` drops a leading UTF-8 byte-order mark.
  return normalizeText(new TextDecoder('utf-8').decode(b));
}
