import type { Handlers } from '../../src/shared/ipc';

/** Handlers for channels a test does not care about. */
export const otherHandlerStubs: Pick<
  Handlers,
  'window:hide' | 'window:minimise' | 'shortcut:get-status' | 'shortcut:change' | 'shortcut:set-recording'
> = {
  'window:hide': () => undefined,
  'window:minimise': () => undefined,
  'shortcut:get-status': () => ({ accelerator: 'Control+Space', registered: true }),
  'shortcut:change': () => ({ accelerator: 'Control+Space', registered: true }),
  'shortcut:set-recording': () => undefined,
};
