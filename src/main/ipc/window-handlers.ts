import type { Handlers } from '../../shared/ipc';

export interface WindowControls {
  hide(): void;
  minimise(): void;
}

export function createWindowHandlers(controls: WindowControls): Pick<Handlers, 'window:hide' | 'window:minimise'> {
  return {
    'window:hide': () => {
      controls.hide();
    },
    'window:minimise': () => {
      controls.minimise();
    },
  };
}
