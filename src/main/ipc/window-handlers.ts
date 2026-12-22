import type { Handlers } from '../../shared/ipc';

export interface WindowControls {
  hide(): void;
  minimise(): void;
  isClickThrough(): boolean;
}

export function createWindowHandlers(
  controls: WindowControls,
): Pick<Handlers, 'window:hide' | 'window:minimise' | 'window:get-click-through'> {
  return {
    'window:hide': () => {
      controls.hide();
    },
    'window:minimise': () => {
      controls.minimise();
    },
    'window:get-click-through': () => controls.isClickThrough(),
  };
}
