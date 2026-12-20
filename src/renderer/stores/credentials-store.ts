import { create } from 'zustand';
import type { CredentialsStatus } from '../../shared/credentials';
import type { Result } from '../../shared/errors';
import type { ProviderId } from '../../shared/providers';

/**
 * Only what the main process says about keys: set or not, and the last 4 characters. The key a person types lives in
 * the input's own component state and is passed straight to `set`; it is never kept here.
 */
interface CredentialsState {
  status: CredentialsStatus | null;
  /** Failure to load the status. */
  error: string | null;
  /** Loads the status and starts listening. Returns the function that stops listening. */
  init(): () => void;
  /** Resolves with an error message, or null on success. */
  save(provider: ProviderId, key: string): Promise<string | null>;
  remove(provider: ProviderId): Promise<string | null>;
  reset(): Promise<string | null>;
  /** Asks the provider for its models, which only works with a valid key. Resolves with an error message, or null. */
  check(provider: ProviderId): Promise<string | null>;
}

export const useCredentialsStore = create<CredentialsState>((set) => {
  const apply = (result: Result<CredentialsStatus>): string | null => {
    if (!result.ok) return result.error.message;
    set({ status: result.value, error: null });
    return null;
  };
  return {
    status: null,
    error: null,
    init() {
      const api = window.sideglass.credentials;
      const stop = api.onChanged((status) => set({ status, error: null }));
      let active = true;
      void api.status().then((result) => {
        if (!active) return;
        const message = apply(result);
        if (message) set({ error: message });
      });
      return () => {
        active = false;
        stop();
      };
    },
    save: async (provider, key) => apply(await window.sideglass.credentials.set(provider, key)),
    remove: async (provider) => apply(await window.sideglass.credentials.delete(provider)),
    reset: async () => apply(await window.sideglass.credentials.reset()),
    async check(provider) {
      const result = await window.sideglass.models.list(provider, true);
      if (!result.ok) return result.error.message;
      return result.value.error ? result.value.error.message : null;
    },
  };
});
