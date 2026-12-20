import { AppFailure } from '../shared/errors';
import type { CredentialsStatus, ProviderKeyStatus } from '../shared/credentials';
import { PROVIDER_IDS, PROVIDER_NAMES, type ProviderId } from '../shared/providers';
import type { CredentialStore } from '../services/credentials/credential-store';

export type KeyFormatResult = { ok: true; key: string } | { ok: false; message: string };

const secretName = (provider: ProviderId) => `provider:${provider}` as const;

/**
 * Only catches typing mistakes, not wrong keys: formats change, and issue 06 finds out whether a key really works.
 * Messages never contain any part of the text.
 */
export function checkKeyFormat(provider: ProviderId, text: string): KeyFormatResult {
  const key = text.trim();
  if (key.length < 20 || key.length > 500) {
    return { ok: false, message: 'A key is 20 to 500 characters long. Check that you copied all of it.' };
  }
  if (!/^[\x21-\x7e]+$/.test(key)) {
    return { ok: false, message: 'A key has only letters, digits and symbols, with no spaces. Check what you pasted.' };
  }
  if (provider === 'openai' && key.startsWith('sk-ant-')) {
    return { ok: false, message: `This looks like a key for ${PROVIDER_NAMES.anthropic}. Enter it in that section.` };
  }
  if (provider === 'anthropic' && key.startsWith('sk-') && !key.startsWith('sk-ant-')) {
    return { ok: false, message: `This looks like a key for ${PROVIDER_NAMES.openai}. Enter it in that section.` };
  }
  return { ok: true, key };
}

export interface ProviderKeys {
  status(): Promise<CredentialsStatus>;
  set(provider: ProviderId, key: string): Promise<CredentialsStatus>;
  delete(provider: ProviderId): Promise<CredentialsStatus>;
  reset(): Promise<CredentialsStatus>;
  /** Main process only (issue 06). No IPC handler may call it. Throws `missing_key` when there is none. */
  getKey(provider: ProviderId): Promise<string>;
}

export interface ProviderKeysOptions {
  /** Called after a key was saved, deleted or reset, so anything cached for that key can be dropped. */
  onKeyChanged?: (provider: ProviderId) => void;
}

export function createProviderKeys(store: CredentialStore, options: ProviderKeysOptions = {}): ProviderKeys {
  const changed = (provider: ProviderId) => options.onKeyChanged?.(provider);
  async function status(): Promise<CredentialsStatus> {
    const storage = await store.storageState();
    const providers = {} as Record<ProviderId, ProviderKeyStatus>;
    for (const provider of PROVIDER_IDS) {
      let entry: ProviderKeyStatus = { state: 'missing', last4: null };
      if (storage !== 'damaged') {
        const state = await store.inspect(secretName(provider));
        if (state === 'unreadable') entry = { state, last4: null };
        if (state === 'set') {
          const key = await store.getSecret(secretName(provider)).catch(() => null);
          entry = key === null ? { state: 'unreadable', last4: null } : { state, last4: key.slice(-4) };
        }
      }
      providers[provider] = entry;
    }
    return { storage, providers };
  }

  return {
    status,
    async set(provider, key) {
      const checked = checkKeyFormat(provider, key);
      if (!checked.ok) throw new AppFailure('invalid_key_format', checked.message);
      try {
        await store.setSecret(secretName(provider), checked.key);
      } finally {
        changed(provider);
      }
      return status();
    },
    async delete(provider) {
      try {
        await store.deleteSecret(secretName(provider));
      } finally {
        changed(provider);
      }
      return status();
    },
    async reset() {
      try {
        await store.resetDamaged();
      } finally {
        for (const provider of PROVIDER_IDS) changed(provider);
      }
      return status();
    },
    async getKey(provider) {
      const key = await store.getSecret(secretName(provider));
      if (key === null) throw new AppFailure('missing_key', `No ${PROVIDER_NAMES[provider]} key is saved.`);
      return key;
    },
  };
}
