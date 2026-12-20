// Sandboxed preload: bundled to one CommonJS file, so it may import only `electron` at runtime.
// Everything from `shared` is imported as a type.
import { contextBridge, ipcRenderer } from 'electron';
import type { Result } from '../shared/errors';
import type { Channel, RequestOf, ResponseOf, SideglassApi } from '../shared/ipc';

async function invoke<C extends Channel>(channel: C, request: RequestOf<C>): Promise<Result<ResponseOf<C>>> {
  try {
    return (await ipcRenderer.invoke(channel, request)) as Result<ResponseOf<C>>;
  } catch {
    return { ok: false, error: { code: 'internal', message: 'Something went wrong.', retryable: false } };
  }
}

const api: SideglassApi = {
  app: {
    info: () => invoke('app:info', undefined),
  },
};

contextBridge.exposeInMainWorld('sideglass', api);
