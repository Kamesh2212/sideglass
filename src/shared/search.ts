import { z } from 'zod';

/** What a search result is. `conversation` and `session` match by title; the others by their text. */
export const SEARCH_KINDS = ['conversation', 'message', 'session', 'segment', 'answer', 'notes', 'knowledge'] as const;
export const SearchKindSchema = z.enum(SEARCH_KINDS);
export type SearchKind = z.infer<typeof SearchKindSchema>;

export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 200;
export const MAX_SEARCH_LIMIT = 50;
export const DEFAULT_SEARCH_LIMIT = 20;
export const SNIPPET_LENGTH = 160;

export const SearchRequestSchema = z.strictObject({
  text: z.string().trim().min(MIN_QUERY_LENGTH).max(MAX_QUERY_LENGTH),
  kinds: z.array(SearchKindSchema).max(SEARCH_KINDS.length).optional(),
  limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).optional(),
});
export type SearchRequest = z.infer<typeof SearchRequestSchema>;

/**
 * `id` is the item itself; `parentId` is the conversation, session or knowledge item to open (the same as `id` for
 * the top-level kinds). `title` is the title of that parent.
 */
export const SearchResultSchema = z.strictObject({
  kind: SearchKindSchema,
  id: z.string(),
  parentId: z.string(),
  title: z.string(),
  snippet: z.string().max(SNIPPET_LENGTH),
  date: z.number().int(),
  score: z.number(),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;
