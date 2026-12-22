import { z } from 'zod';
import { ERROR_CODES, type ErrorCode } from './errors';

/** Limits of the knowledge base (issue 20). */
export const MAX_KNOWLEDGE_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_KNOWLEDGE_ITEMS = 200;
export const MAX_KNOWLEDGE_CHARS = 5_000_000;
/** One typed note. Large enough for a page of text or many, small enough to edit. */
export const MAX_NOTE_CHARS = 200_000;
export const MAX_KNOWLEDGE_TITLE_LENGTH = 200;
/** A parser that has not answered after this long is killed. */
export const PARSE_TIMEOUT_MS = 30_000;

/** `other`: a file of a type that is not supported; it is kept as a failed item so the user sees why. */
export const KNOWLEDGE_SOURCE_TYPES = ['note', 'txt', 'md', 'pdf', 'docx', 'other'] as const;
export const KnowledgeSourceTypeSchema = z.enum(KNOWLEDGE_SOURCE_TYPES);
export type KnowledgeSourceType = z.infer<typeof KnowledgeSourceTypeSchema>;

/** `no_text`: a file with nothing to read, for example a scanned PDF (there is no OCR). */
export const KNOWLEDGE_STATUSES = ['ready', 'failed', 'no_text'] as const;
export const KnowledgeStatusSchema = z.enum(KNOWLEDGE_STATUSES);
export type KnowledgeStatus = z.infer<typeof KnowledgeStatusSchema>;

/** `title` is null, and `unreadable` true, when the stored title cannot be decrypted. */
export const KnowledgeItemSchema = z.strictObject({
  id: z.string(),
  title: z.string().nullable(),
  unreadable: z.boolean(),
  sourceType: KnowledgeSourceTypeSchema,
  fileName: z.string().nullable(),
  charCount: z.number().int().nonnegative(),
  chunkCount: z.number().int().nonnegative(),
  status: KnowledgeStatusSchema,
  errorCode: z.enum(ERROR_CODES).nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type KnowledgeItem = z.infer<typeof KnowledgeItemSchema>;

const IdSchema = z.string().min(1).max(100);
const TitleSchema = z.string().trim().min(1).max(MAX_KNOWLEDGE_TITLE_LENGTH);
const NoteTextSchema = z.string().max(MAX_NOTE_CHARS);

export const KnowledgeAddNoteRequestSchema = z.strictObject({ title: TitleSchema, text: NoteTextSchema });
export type KnowledgeAddNoteRequest = z.infer<typeof KnowledgeAddNoteRequestSchema>;
export const KnowledgeUpdateNoteRequestSchema = z.strictObject({
  id: IdSchema,
  title: TitleSchema,
  text: NoteTextSchema,
});
export type KnowledgeUpdateNoteRequest = z.infer<typeof KnowledgeUpdateNoteRequestSchema>;
export const KnowledgeRenameRequestSchema = z.strictObject({ id: IdSchema, title: TitleSchema });
export const KnowledgeIdRequestSchema = z.strictObject({ id: IdSchema });

/** The new items of one `knowledge:add`; empty when the user cancelled the dialog. */
export const KnowledgeAddResultSchema = z.strictObject({ items: z.array(KnowledgeItemSchema) });
export type KnowledgeAddResult = z.infer<typeof KnowledgeAddResultSchema>;

/** The start of the item, and for a note its whole text, for editing. */
export const KnowledgePreviewSchema = z.strictObject({ preview: z.string(), note: z.string().nullable() });
export type KnowledgePreview = z.infer<typeof KnowledgePreviewSchema>;

/** What the page shows for an item that did not become `ready`. Fixed per code: never file content. */
export function knowledgeProblemText(status: KnowledgeStatus, code: ErrorCode | null): string | null {
  if (status === 'ready') return null;
  if (status === 'no_text') return 'No text found. Scanned documents are not supported (there is no text recognition).';
  switch (code) {
    case 'knowledge_unsupported':
      return 'This type of file is not supported. Use .txt, .md, .pdf or .docx.';
    case 'knowledge_too_large':
      return 'This file is larger than 20 MB.';
    case 'knowledge_limit':
      return 'Your knowledge base is full (200 items or 5 million characters). Delete something first.';
    case 'timeout':
      return 'Reading this file took too long.';
    default:
      return 'This file could not be read. It may be damaged or protected.';
  }
}
