import type { Handlers } from '../../shared/ipc';

export interface WindowControls {
  hide(): void;
  minimise(): void;
  isClickThrough(): boolean;
  setExpanded(expanded: boolean): void;
  isCollapsed(): boolean;
}

export function createWindowHandlers(
  controls: WindowControls,
): Pick<
  Handlers,
  'window:hide' | 'window:minimise' | 'window:get-click-through' | 'window:set-expanded' | 'window:get-collapsed'
> {
  return {
    'window:hide': () => {
      controls.hide();
    },
    'window:minimise': () => {
      controls.minimise();
    },
    'window:get-click-through': () => controls.isClickThrough(),
    'window:set-expanded': ({ expanded }) => {
      controls.setExpanded(expanded);
    },
    'window:get-collapsed': () => controls.isCollapsed(),
  };
}
