/** Methods that only read: they never mark the index as stale. */
const READS = new Set(['get', 'list', 'chunks', 'preview', 'totals', 'snapshot', 'resolve', 'current']);

/**
 * The same repository, but every method that is not a read tells `onWrite` after it has run. This is how the search
 * index learns that a group of data changed without each repository knowing about the index.
 */
export function watchWrites<T extends object>(repo: T, onWrite: () => void): T {
  const wrap = (value: object): object => {
    const out: Record<string, unknown> = {};
    for (const [name, member] of Object.entries(value)) {
      if (typeof member === 'function') {
        out[name] = READS.has(name)
          ? member
          : (...args: unknown[]) => {
              const result = (member as (...a: unknown[]) => unknown)(...args);
              onWrite();
              return result;
            };
      } else if (member && typeof member === 'object') out[name] = wrap(member);
      else out[name] = member;
    }
    return out;
  };
  return wrap(repo) as T;
}
