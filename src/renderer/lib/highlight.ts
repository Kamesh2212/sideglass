export interface HighlightPart {
  text: string;
  hit: boolean;
}

/** Words of the query that can be marked in a snippet: lowercase, and the plural "s" dropped like the search does. */
function wordsOf(query: string): string[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)))];
}

/**
 * Splits `text` into parts, marking where a query word starts a word of the text. Plain text in, plain text out: the
 * page draws the parts as React text, never as HTML.
 */
export function highlightParts(text: string, query: string): HighlightPart[] {
  const words = wordsOf(query)
    .filter((w) => w.length >= 1)
    .sort((a, b) => b.length - a.length);
  if (words.length === 0 || text === '') return [{ text, hit: false }];
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${escaped.join('|')})`, 'giu');
  const parts: HighlightPart[] = [];
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), hit: false });
    parts.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), hit: false });
  return parts.length > 0 ? parts : [{ text, hit: false }];
}
