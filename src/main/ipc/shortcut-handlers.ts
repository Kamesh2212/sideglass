import type { Handlers } from '../../shared/ipc';
import type { ShortcutManager } from '../shortcut-manager';

export function createShortcutHandlers(
  shortcuts: ShortcutManager,
): Pick<Handlers, 'shortcut:get-status' | 'shortcut:change' | 'shortcut:set-recording'> {
  return {
    'shortcut:get-status': () => shortcuts.getStatus(),
    'shortcut:change': ({ accelerator }) => shortcuts.change(accelerator),
    'shortcut:set-recording': ({ active }) => {
      shortcuts.setRecording(active);
    },
  };
}
