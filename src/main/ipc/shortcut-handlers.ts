import type { Handlers } from '../../shared/ipc';
import type { ShortcutManager } from '../shortcut-manager';

export function createShortcutHandlers(
  shortcuts: ShortcutManager,
): Pick<Handlers, 'shortcut:get-status' | 'shortcut:change' | 'shortcut:set-recording'> {
  return {
    'shortcut:get-status': () => shortcuts.getStatus(),
    'shortcut:change': ({ name, accelerator }) => shortcuts.change(name, accelerator),
    'shortcut:set-recording': ({ active }) => {
      shortcuts.setRecording(active);
    },
  };
}
