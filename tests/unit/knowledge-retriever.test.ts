import { describe, expect, it } from 'vitest';
import { approxTokens } from '../../src/services/knowledge/chunker';
import {
  createIndex,
  createRetriever,
  MAX_SNIPPET_TOKENS,
  MAX_SNIPPETS,
  tokenize,
} from '../../src/services/knowledge/retriever';
import type { StoredChunk } from '../../src/services/storage/knowledge-repository';

const chunk = (itemId: string, title: string, idx: number, text: string): StoredChunk => ({ itemId, title, idx, text });

const LIBRARY: StoredChunk[] = [
  chunk(
    'i1',
    'Billing migration',
    0,
    'We moved the billing service from MySQL to Postgres in March. Postgres gave us JSONB columns and better indexes.',
  ),
  chunk(
    'i1',
    'Billing migration',
    1,
    'The cut-over ran over a weekend with a read-only window of forty minutes for the invoices table.',
  ),
  chunk(
    'i2',
    'Pet care',
    0,
    'Quokkas are small marsupials. Feed the cat twice a day and clean the aquarium every second week.',
  ),
  chunk(
    'i3',
    'Holiday plan',
    0,
    'Flights to Lisbon leave on Friday morning. The hotel is near the tram line and the old castle.',
  ),
  chunk(
    'i4',
    'Team handbook',
    0,
    'Our on-call rotation changes every Monday. The escalation policy is described on the wiki page.',
  ),
];

describe('tokenize', () => {
  it('lowercases, drops stop words and short noise, and folds plurals', () => {
    expect(tokenize('What are the Quokkas doing in Lisbon, 2026?')).toEqual(['quokka', 'doing', 'lisbon', '2026']);
  });
  it('keeps letters of other scripts', () => {
    expect(tokenize('Größe über Café')).toEqual(['größe', 'über', 'café']);
  });
});

describe('retriever ranking (BM25)', () => {
  const index = createIndex(LIBRARY);

  it('ranks the chunk that answers the question first', () => {
    const hits = index.search('Why did you move billing from MySQL to Postgres?');
    expect(hits[0]).toMatchObject({ marker: 'K1', itemId: 'i1', title: 'Billing migration' });
    expect(hits[0]!.text).toContain('JSONB');
  });

  it('finds other documents for other questions', () => {
    expect(index.search('When do the flights to Lisbon leave?')[0]).toMatchObject({ itemId: 'i3' });
    expect(index.search('How often should I feed the cat?')[0]).toMatchObject({ itemId: 'i2' });
    expect(index.search('Who is on-call on Monday?')[0]).toMatchObject({ itemId: 'i4' });
  });

  it('numbers the markers in rank order', () => {
    const hits = index.search('billing invoices Postgres cut-over');
    expect(hits.map((h) => h.marker)).toEqual(hits.map((_, i) => `K${i + 1}`));
    expect(hits.length).toBeGreaterThanOrEqual(2);
  });

  it('returns nothing for a question that has no word in common with the library', () => {
    expect(index.search('Explain how photosynthesis works in plants')).toEqual([]);
  });

  it('returns nothing for an empty query, an empty library or only stop words', () => {
    expect(index.search('')).toEqual([]);
    expect(index.search('what is the')).toEqual([]);
    expect(createIndex([]).search('billing')).toEqual([]);
  });

  it('needs two matching words when the question has three or more, so one common word cannot pull a chunk in', () => {
    // "billing" matches, but nothing else of this long question does.
    expect(index.search('Describe the sunset over mountains while the billing')).toEqual([]);
  });

  it('is deterministic', () => {
    expect(index.search('billing Postgres')).toEqual(index.search('billing Postgres'));
  });

  it('sends at most four chunks', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      chunk(`i${i}`, `Doc ${i}`, 0, `pelican facts number ${i} about pelican habits`),
    );
    expect(createIndex(many).search('pelican habits').length).toBeLessThanOrEqual(MAX_SNIPPETS);
  });

  it('keeps the total within 2,000 tokens, cutting the last chunk to fit', () => {
    const body = (word: string) => `${word} `.repeat(700).trim(); // about 3,500 characters
    const big = [
      chunk('a', 'A', 0, `heron ${body('alpha')}`),
      chunk('b', 'B', 0, `heron ${body('beta')}`),
      chunk('c', 'C', 0, `heron ${body('gamma')}`),
    ];
    // Unrelated chunks make "heron" a rare word, as it would be in a real library.
    const filler = Array.from({ length: 12 }, (_, i) =>
      chunk(`f${i}`, `Filler ${i}`, 0, `ordinary text about topic${i}`),
    );
    const hits = createIndex([...big, ...filler]).search('heron');
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.reduce((sum, h) => sum + approxTokens(h.text), 0)).toBeLessThanOrEqual(MAX_SNIPPET_TOKENS);
  });

  it('puts the title in the search, so a title word finds the document', () => {
    expect(createIndex(LIBRARY).search('holiday')[0]).toMatchObject({ itemId: 'i3' });
  });
});

describe('createRetriever', () => {
  it('builds the index on first use, and again after invalidate()', () => {
    let loads = 0;
    let data = LIBRARY;
    const retriever = createRetriever(() => {
      loads++;
      return data;
    });
    expect(retriever.search('Lisbon flights')[0]).toMatchObject({ itemId: 'i3' });
    retriever.search('Lisbon flights');
    expect(loads).toBe(1);
    data = [chunk('n', 'New', 0, 'Penguins live in Antarctica and eat fish')];
    expect(retriever.search('Lisbon flights')[0]).toMatchObject({ itemId: 'i3' }); // still the old index
    retriever.invalidate();
    expect(retriever.search('Lisbon flights')).toEqual([]);
    expect(retriever.search('penguins Antarctica')[0]).toMatchObject({ itemId: 'n' });
    expect(loads).toBe(2);
  });

  it('returns nothing while the data cannot be loaded, and tries again next time', () => {
    let locked = true;
    const retriever = createRetriever(() => {
      if (locked) throw new Error('locked');
      return LIBRARY;
    });
    expect(retriever.search('Lisbon flights')).toEqual([]);
    locked = false;
    expect(retriever.search('Lisbon flights')[0]).toMatchObject({ itemId: 'i3' });
  });
});
