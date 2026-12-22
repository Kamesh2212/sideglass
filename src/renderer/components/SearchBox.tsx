import { useEffect, useRef, useState } from 'react';
import type { SearchKind, SearchResult } from '../../shared/search';
import { highlightParts } from '../lib/highlight';
import { openSearchResult } from '../lib/open-result';
import { useSearchStore } from '../stores/search-store';
import { focusRing } from './chat/styles';

const GROUPS: { kind: SearchKind; label: string }[] = [
  { kind: 'conversation', label: 'Conversations' },
  { kind: 'message', label: 'Messages' },
  { kind: 'session', label: 'Sessions' },
  { kind: 'segment', label: 'Transcripts' },
  { kind: 'answer', label: 'Answers' },
  { kind: 'notes', label: 'Notes' },
  { kind: 'knowledge', label: 'Knowledge' },
];

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightParts(text, query).map((part, i) =>
        part.hit ? (
          <mark key={i} data-testid="search-hit" className="rounded bg-amber-200 px-0.5 text-neutral-900">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

/** The field at the top of the history. Ctrl+K anywhere in the window puts the keyboard here. */
export function SearchBox() {
  const query = useSearchStore((s) => s.query);
  const setQuery = useSearchStore((s) => s.setQuery);
  const focusTick = useSearchStore((s) => s.focusTick);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusTick > 0) {
      input.current?.focus();
      input.current?.select();
    }
  }, [focusTick]);
  return (
    <input
      ref={input}
      type="search"
      data-testid="search-input"
      aria-label="Search conversations, sessions, notes and documents"
      placeholder="Search…  (Ctrl+K)"
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && query !== '') {
          e.preventDefault();
          e.stopPropagation();
          setQuery('');
        }
      }}
      className={`w-full rounded border border-neutral-400 bg-white px-2 py-1.5 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`}
    />
  );
}

/** Results grouped by kind; the matching words are marked in the snippet. */
export function SearchResults() {
  const query = useSearchStore((s) => s.query);
  const results = useSearchStore((s) => s.results);
  const status = useSearchStore((s) => s.status);
  const message = useSearchStore((s) => s.message);
  const [notice, setNotice] = useState<string | null>(null);

  const open = async (r: SearchResult) => setNotice(await openSearchResult(r));

  if (status === 'locked' || status === 'error') {
    return (
      <p role="alert" data-testid="search-error" className="text-sm text-red-800 dark:text-red-300">
        {message}
      </p>
    );
  }
  if (status === 'loading' && results.length === 0) {
    return (
      <p data-testid="search-loading" className="text-sm text-neutral-700 dark:text-neutral-300">
        Searching…
      </p>
    );
  }
  if (results.length === 0) {
    return (
      <p data-testid="search-empty" className="text-sm text-neutral-700 dark:text-neutral-300">
        Nothing found.
      </p>
    );
  }
  return (
    <div data-testid="search-results" className="space-y-3">
      {notice && (
        <p role="alert" className="text-sm text-red-800 dark:text-red-300">
          {notice}
        </p>
      )}
      {GROUPS.map(({ kind, label }) => {
        const rows = results.filter((r) => r.kind === kind);
        if (rows.length === 0) return null;
        return (
          <section key={kind} data-testid={`search-group-${kind}`} aria-label={label}>
            <h2 className="mb-1 text-xs font-semibold tracking-wide text-neutral-700 uppercase dark:text-neutral-300">
              {label}
            </h2>
            <ul className="divide-y divide-neutral-200 dark:divide-neutral-700">
              {rows.map((r) => (
                <li key={`${r.kind}-${r.id}`}>
                  <button
                    type="button"
                    data-testid="search-result"
                    data-kind={r.kind}
                    data-id={r.id}
                    className={`block w-full rounded px-1 py-1.5 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 ${focusRing}`}
                    onClick={() => void open(r)}
                  >
                    <span className="block truncate text-sm font-medium">
                      <Marked text={r.title === '' ? 'Untitled' : r.title} query={query} />
                    </span>
                    {r.snippet !== '' && (
                      <span className="block text-xs break-words text-neutral-700 dark:text-neutral-300">
                        <Marked text={r.snippet} query={query} />
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
