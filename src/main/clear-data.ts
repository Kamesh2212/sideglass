import { AppFailure } from '../shared/errors';
import type { HistoryState } from '../shared/history';
import { PROVIDER_IDS, type ProviderId } from '../shared/providers';

export interface ClearAllDataDeps {
  chat: { abandonAll(): void };
  history: { clear(): Promise<HistoryState> };
  providerKeys: { delete(provider: ProviderId): Promise<unknown> };
  /** Puts every setting back to its default and applies it (shortcut, capture protection). */
  resetSettings: () => void;
  /** Empties `model_cache`. */
  clearModelCache: () => void;
  /** Deletes the custom modes. The built-in ones stay. */
  clearCustomModes: () => void;
  /** Deletes the knowledge base (issue 20): it is user data. "Delete all history" keeps it; this does not. */
  clearKnowledge: () => void;
  /** Tells the page: history, credentials, settings and conversations changed. */
  announce: () => Promise<void>;
}

/**
 * In order: forget running replies, delete the history (new data key), delete both API keys, reset settings, empty
 * the model cache, delete the custom modes, delete the knowledge base, then announce. The first failure stops the rest and is thrown. Files stay where they are.
 */
export async function clearAllData(deps: ClearAllDataDeps): Promise<void> {
  deps.chat.abandonAll();
  const state = await deps.history.clear();
  if (state.state !== 'ready') {
    throw new AppFailure('storage_failed', 'Your data could not be cleared. Nothing else was removed.', true);
  }
  for (const provider of PROVIDER_IDS) await deps.providerKeys.delete(provider);
  deps.resetSettings();
  deps.clearModelCache();
  deps.clearCustomModes();
  deps.clearKnowledge();
  await deps.announce();
}
