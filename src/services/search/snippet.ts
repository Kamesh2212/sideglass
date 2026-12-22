import { tokenize } from '../knowledge/retriever';

/**
 * A piece of `text` of at most `max` characters, centred on the place where most of the searched words meet.
 * Whitespace is collapsed; a cut edge is shown as "…". Without a match it is the start of the text.
 */
export function makeSnippet(text: string, exact: readonly string[], prefix: string | null, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const wanted = new Set(exact);
  const hits: { at: number; end: number; term: string }[] = [];
  for (const m of flat.matchAll(/[\p{L}\p{N}]+/gu)) {
    const stem = tokenize(m[0])[0];
    if (!stem) continue;
    if (wanted.has(stem)) hits.push({ at: m.index, end: m.index + m[0].length, term: stem });
    else if (prefix !== null && stem.startsWith(prefix))
      hits.push({ at: m.index, end: m.index + m[0].length, term: prefix });
    if (hits.length >= 500) break;
  }
  let start = 0;
  if (hits.length > 0) {
    let best = 0;
    let bestCount = -1;
    for (let i = 0; i < hits.length; i++) {
      const seen = new Set<string>();
      for (let j = i; j < hits.length && (hits[j]?.end ?? 0) - (hits[i]?.at ?? 0) <= max; j++)
        seen.add(hits[j]?.term ?? '');
      if (seen.size > bestCount) {
        bestCount = seen.size;
        best = i;
      }
    }
    const hit = hits[best];
    if (hit) start = Math.max(0, Math.floor((hit.at + hit.end) / 2 - max / 2));
  }
  let end = Math.min(flat.length, start + max);
  start = Math.max(0, end - max);
  const lead = start > 0 ? '…' : '';
  const tail = end < flat.length ? '…' : '';
  const room = max - lead.length - tail.length;
  end = Math.min(flat.length, start + room);
  return `${lead}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`.slice(0, max);
}
