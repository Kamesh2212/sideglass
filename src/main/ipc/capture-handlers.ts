import type { Handlers } from '../../shared/ipc';
import type { CaptureProtection } from '../capture-protection';

export function createCaptureHandlers(
  capture: CaptureProtection,
): Pick<Handlers, 'capture:get-status' | 'capture:set-enabled'> {
  return {
    'capture:get-status': () => capture.getStatus(),
    'capture:set-enabled': ({ enabled }) => capture.setEnabled(enabled),
  };
}
