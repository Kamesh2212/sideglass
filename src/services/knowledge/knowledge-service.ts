import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { AppFailure, type ErrorCode } from '../../shared/errors';
import {
  MAX_KNOWLEDGE_CHARS,
  MAX_KNOWLEDGE_FILE_BYTES,
  MAX_KNOWLEDGE_ITEMS,
  MAX_KNOWLEDGE_TITLE_LENGTH,
  type KnowledgeItem,
  type KnowledgePreview,
} from '../../shared/knowledge';
import type { KnowledgeRepository } from '../storage/knowledge-repository';
import { chunkText } from './chunker';
import type { ParseBytes } from './parser-host';
import { decodeText, kindOf, normalizeText, type FileKind } from './parsers';
import { createRetriever, type KnowledgeSnippet } from './retriever';

export interface KnowledgeServiceDeps {
  repo: KnowledgeRepository;
  /** Parses a PDF or DOCX in the parser process. */
  parse: ParseBytes;
  /** Something changed: the page reloads its list, and the search index is dropped. */
  onChanged: () => void;
}

export interface KnowledgeService {
  /** Reads, parses and stores each file one after the other; a file that cannot be used becomes a failed item. */
  addFiles(paths: readonly string[]): Promise<KnowledgeItem[]>;
  addNote(input: { title: string; text: string }): Promise<KnowledgeItem>;
  updateNote(input: { id: string; title: string; text: string }): Promise<KnowledgeItem>;
  rename(id: string, title: string): KnowledgeItem;
  delete(id: string): void;
  list(): KnowledgeItem[];
  preview(id: string): KnowledgePreview;
  /** The best excerpts for a question, for the prompt. Empty while the history is locked. Never throws. */
  retrieve(query: string): KnowledgeSnippet[];
  /** Drops the in-memory search index: after the history was locked or cleared. */
  invalidate(): void;
}

const codeOf = (error: unknown): ErrorCode => (error instanceof AppFailure ? error.error.code : 'knowledge_unreadable');

/** The file name without its extension, within the title limit. */
function titleOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const base = (dot > 0 ? fileName.slice(0, dot) : fileName).trim();
  return (base === '' ? fileName : base).slice(0, MAX_KNOWLEDGE_TITLE_LENGTH);
}

export function createKnowledgeService(deps: KnowledgeServiceDeps): KnowledgeService {
  const { repo } = deps;
  const retriever = createRetriever(() => repo.chunks());
  const changed = (): void => {
    retriever.invalidate();
    deps.onChanged();
  };
  /** Additions run one at a time, so the limits are checked against the true totals. */
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const result = queue.then(task, task);
    queue = result.catch(() => undefined);
    return result;
  };

  const full = () => new AppFailure('knowledge_limit', 'The knowledge base is full. Delete something first.');

  async function textOf(kind: FileKind, bytes: Uint8Array): Promise<string> {
    if (kind === 'txt' || kind === 'md') return decodeText(bytes);
    return normalizeText(await deps.parse(kind, bytes));
  }

  async function addOne(file: string): Promise<KnowledgeItem> {
    const fileName = path.basename(file);
    const kind = kindOf(fileName);
    const base = { title: titleOf(fileName), fileName, body: null, charCount: 0, chunks: [] as string[] };
    const failed = (code: ErrorCode) =>
      repo.add({ ...base, sourceType: kind ?? 'other', status: 'failed', errorCode: code });
    if (!kind) return failed('knowledge_unsupported');
    let size: number;
    try {
      size = (await stat(file)).size;
    } catch {
      return failed('knowledge_unreadable');
    }
    // An oversized file is never read.
    if (size > MAX_KNOWLEDGE_FILE_BYTES) return failed('knowledge_too_large');
    let text: string;
    try {
      text = await textOf(kind, await readFile(file));
    } catch (error) {
      return failed(codeOf(error));
    }
    if (text === '') return repo.add({ ...base, sourceType: kind, status: 'no_text', errorCode: null });
    if (repo.totals().chars + text.length > MAX_KNOWLEDGE_CHARS) return failed('knowledge_limit');
    return repo.add({
      ...base,
      sourceType: kind,
      charCount: text.length,
      chunks: chunkText(text),
      status: 'ready',
      errorCode: null,
    });
  }

  function checkNote(text: string, replacing: number): string {
    const clean = normalizeText(text);
    if (clean === '') throw new AppFailure('invalid_request', 'A note needs some text.');
    if (repo.totals().chars - replacing + clean.length > MAX_KNOWLEDGE_CHARS) throw full();
    return clean;
  }

  return {
    addFiles: (paths) =>
      enqueue(async () => {
        if (paths.length === 0) return [];
        if (repo.totals().items + paths.length > MAX_KNOWLEDGE_ITEMS) throw full();
        const items: KnowledgeItem[] = [];
        try {
          for (const file of paths) items.push(await addOne(file));
        } finally {
          if (items.length > 0) changed();
        }
        return items;
      }),

    addNote: ({ title, text }) =>
      enqueue(async () => {
        if (repo.totals().items + 1 > MAX_KNOWLEDGE_ITEMS) throw full();
        const clean = checkNote(text, 0);
        const item = repo.add({
          title,
          sourceType: 'note',
          fileName: null,
          body: clean,
          charCount: clean.length,
          status: 'ready',
          errorCode: null,
          chunks: chunkText(clean),
        });
        changed();
        return item;
      }),

    updateNote: ({ id, title, text }) =>
      enqueue(async () => {
        const current = repo.get(id);
        if (current.sourceType !== 'note') throw new AppFailure('invalid_request', 'Only notes can be edited.');
        const clean = checkNote(text, current.charCount);
        const item = repo.replaceNote(id, { title, body: clean, charCount: clean.length, chunks: chunkText(clean) });
        changed();
        return item;
      }),

    rename(id, title) {
      const item = repo.rename(id, title);
      changed();
      return item;
    },

    delete(id) {
      repo.delete(id);
      changed();
    },

    list: () => repo.list(),
    preview: (id) => repo.preview(id),
    retrieve: (query) => retriever.search(query),
    invalidate: () => retriever.invalidate(),
  };
}
