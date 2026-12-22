/** About 800 tokens, at about 4 characters each. */
export const CHUNK_CHARS = 3_200;
/** About 100 tokens carried from the end of one chunk to the start of the next. */
export const OVERLAP_CHARS = 400;

/** Roughly 4 characters per token for prose; used for the knowledge limits only. */
export const approxTokens = (text: string): number => Math.ceil(text.length / 4);

/** A paragraph longer than a chunk, cut at sentence ends where it can, else at spaces, else anywhere. */
function splitLong(paragraph: string): string[] {
  const pieces: string[] = [];
  let rest = paragraph;
  while (rest.length > CHUNK_CHARS) {
    const window = rest.slice(0, CHUNK_CHARS);
    const sentence = Math.max(window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! '));
    const space = window.lastIndexOf(' ');
    const cut = sentence > CHUNK_CHARS / 2 ? sentence + 1 : space > CHUNK_CHARS / 2 ? space : CHUNK_CHARS;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest !== '') pieces.push(rest);
  return pieces;
}

/** The last whole paragraphs that fit in the overlap, or the tail of the last paragraph cut at a space. */
function overlapOf(units: readonly string[]): string[] {
  const kept: string[] = [];
  let size = 0;
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i]!;
    const add = unit.length + (kept.length > 0 ? 2 : 0);
    if (size + add > OVERLAP_CHARS) break;
    kept.unshift(unit);
    size += add;
  }
  if (kept.length > 0) return kept;
  const last = units.at(-1) ?? '';
  const tail = last.slice(-OVERLAP_CHARS);
  const space = tail.indexOf(' ');
  const trimmed = (space > 0 && space < tail.length - 1 ? tail.slice(space + 1) : tail).trim();
  return trimmed === '' ? [] : [trimmed];
}

/**
 * Splits text into chunks of at most `CHUNK_CHARS`, on paragraph boundaries, each starting with the end of the one
 * before it. Empty or blank text gives no chunks. Pure.
 */
export function chunkText(text: string): string[] {
  const units = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .flatMap((p) => (p.length > CHUNK_CHARS ? splitLong(p) : [p]));
  const chunks: string[] = [];
  let current: string[] = [];
  let size = 0;
  let fresh = 0;
  for (const unit of units) {
    const add = unit.length + (current.length > 0 ? 2 : 0);
    if (current.length > 0 && size + add > CHUNK_CHARS) {
      chunks.push(current.join('\n\n'));
      current = overlapOf(current);
      size = current.join('\n\n').length;
      fresh = 0;
      if (current.length > 0 && size + 2 + unit.length > CHUNK_CHARS) {
        current = [];
        size = 0;
      }
    }
    size += unit.length + (current.length > 0 ? 2 : 0);
    current.push(unit);
    fresh++;
  }
  if (fresh > 0) chunks.push(current.join('\n\n'));
  return chunks;
}
