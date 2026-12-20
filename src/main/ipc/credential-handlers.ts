import type { CredentialsStatus } from '../../shared/credentials';
import type { Handlers } from '../../shared/ipc';
import type { ProviderKeys } from '../provider-keys';

type CredentialChannels = 'credentials:status' | 'credentials:set' | 'credentials:delete' | 'credentials:reset';

/** Deliberately has no way to read a key: `getKey` is not passed in. */
export function createCredentialHandlers(
  keys: Pick<ProviderKeys, 'status' | 'set' | 'delete' | 'reset'>,
  onChanged: (status: CredentialsStatus) => void,
): Pick<Handlers, CredentialChannels> {
  const changed = (status: CredentialsStatus) => {
    onChanged(status);
    return status;
  };
  return {
    'credentials:status': () => keys.status(),
    'credentials:set': async ({ provider, key }) => changed(await keys.set(provider, key)),
    'credentials:delete': async ({ provider }) => changed(await keys.delete(provider)),
    'credentials:reset': async () => changed(await keys.reset()),
  };
}
