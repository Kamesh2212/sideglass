import type { KnowledgeItem } from '../../shared/knowledge';

export const DELETED_DOCUMENT = 'deleted document';

/** The names shown under a reply: the title of each document it used, or "deleted document" when it is gone. */
export function usedDocuments(refs: readonly string[], items: readonly KnowledgeItem[]): string[] {
  return refs.map((id) => {
    const item = items.find((i) => i.id === id);
    return item ? (item.title ?? 'unreadable document') : DELETED_DOCUMENT;
  });
}

/** "12,345 characters · 3 parts", or "no text" for an item with nothing stored. */
export function sizeLabel(item: Pick<KnowledgeItem, 'charCount' | 'chunkCount'>): string {
  if (item.charCount === 0) return 'no text';
  const parts = item.chunkCount === 1 ? '1 part' : `${item.chunkCount} parts`;
  return `${item.charCount.toLocaleString('en-US')} characters · ${parts}`;
}

export const SOURCE_LABELS: Record<KnowledgeItem['sourceType'], string> = {
  note: 'Note',
  txt: 'Text file',
  md: 'Markdown file',
  pdf: 'PDF',
  docx: 'Word document',
  other: 'Unsupported file',
};
