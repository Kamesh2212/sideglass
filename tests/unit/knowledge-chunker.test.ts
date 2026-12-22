import { describe, expect, it } from 'vitest';
import { CHUNK_CHARS, chunkText, OVERLAP_CHARS } from '../../src/services/knowledge/chunker';

const para = (label: string, length: number): string =>
  `${label} ${'word '.repeat(Math.ceil(length / 5))}`.slice(0, length).trim();

describe('chunkText', () => {
  it('gives no chunks for empty or blank text', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText(' \n\n  \n')).toEqual([]);
  });

  it('keeps short text in one chunk, paragraphs kept apart', () => {
    expect(chunkText('First paragraph.\n\nSecond paragraph.')).toEqual(['First paragraph.\n\nSecond paragraph.']);
  });

  it('splits on paragraph boundaries and never exceeds the chunk size', () => {
    const text = Array.from({ length: 12 }, (_, i) => para(`P${i}`, 900)).join('\n\n');
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(CHUNK_CHARS);
    // Every paragraph appears whole in some chunk.
    for (let i = 0; i < 12; i++) expect(chunks.some((c) => c.includes(para(`P${i}`, 900)))).toBe(true);
  });

  it('starts each chunk with the end of the one before it', () => {
    const text = Array.from({ length: 14 }, (_, i) => para(`Q${i}`, 300)).join('\n\n');
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (let i = 1; i < chunks.length; i++) {
      const lastParagraphBefore = chunks[i - 1]!.split('\n\n').at(-1)!;
      expect(chunks[i]!.startsWith(lastParagraphBefore)).toBe(true);
      expect(lastParagraphBefore.length).toBeLessThanOrEqual(OVERLAP_CHARS);
    }
  });

  it('cuts a paragraph longer than a chunk, at spaces', () => {
    const chunks = chunkText(para('Long', 10_000));
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(CHUNK_CHARS);
  });

  it('terminates on text with no spaces at all', () => {
    const chunks = chunkText('x'.repeat(20_000));
    expect(chunks.length).toBeGreaterThanOrEqual(7);
    expect(chunks.join('').length).toBeGreaterThanOrEqual(20_000);
  });

  it('is deterministic', () => {
    const text = Array.from({ length: 30 }, (_, i) => para(`D${i}`, 500)).join('\n\n');
    expect(chunkText(text)).toEqual(chunkText(text));
  });
});
