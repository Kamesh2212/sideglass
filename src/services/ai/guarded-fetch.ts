import { AppFailure } from '../../shared/errors';

/**
 * Wraps `fetch` so a key can only go to one origin: the provider's endpoint. Redirects are errors, so a key cannot
 * follow one to another host.
 */
export function createGuardedFetch(endpoint: string, inner: typeof fetch = fetch): typeof fetch {
  const origin = new URL(endpoint).origin;
  return async (input, init) => {
    const raw = input instanceof Request ? input.url : input instanceof URL ? input.href : String(input);
    let target: URL | null = null;
    try {
      target = new URL(raw);
    } catch {
      // handled below
    }
    if (!target || target.origin !== origin) {
      throw new AppFailure('internal', 'A request to an unexpected address was blocked.');
    }
    return inner(input, { ...init, redirect: 'error' });
  };
}
