import type { Menu, MenuItemConstructorOptions, NativeImage, Tray } from 'electron';

export interface TrayActions {
  show(): void;
  openSettings(): void;
  quit(): void;
  isClickThrough(): boolean;
  setClickThrough(on: boolean): void;
}

/** The tray menu as plain data, so its actions are tested without Electron. */
export function buildTrayMenuTemplate(actions: TrayActions): MenuItemConstructorOptions[] {
  return [
    { label: 'Show Sideglass', click: () => actions.show() },
    { label: 'Settings', click: () => actions.openSettings() },
    {
      label: 'Click-through',
      type: 'checkbox',
      checked: actions.isClickThrough(),
      click: () => actions.setClickThrough(!actions.isClickThrough()),
    },
    { type: 'separator' },
    { label: 'Quit', click: () => actions.quit() },
  ];
}

export interface TrayDeps {
  Tray: new (image: NativeImage) => Tray;
  Menu: { buildFromTemplate(template: MenuItemConstructorOptions[]): Menu };
  icon: NativeImage;
}

export interface TrayHandle {
  /** Builds the menu again, so the Click-through item shows the current state. */
  refresh(): void;
  /** The tooltip says "Sideglass - listening" (or "paused") while a session is open, so it shows even with the window hidden. */
  setListening(state: 'listening' | 'paused' | null): void;
  getTooltip(): string;
  destroy(): void;
}

export function createTray(deps: TrayDeps, actions: TrayActions): TrayHandle {
  const tray = new deps.Tray(deps.icon);
  let tooltip = 'Sideglass';
  tray.setToolTip(tooltip);
  const refresh = () => tray.setContextMenu(deps.Menu.buildFromTemplate(buildTrayMenuTemplate(actions)));
  refresh();
  tray.on('click', () => actions.show());
  // The caller keeps this handle for the life of the app, so the tray is not garbage collected.
  return {
    refresh,
    setListening: (state) => {
      tooltip = state === null ? 'Sideglass' : `Sideglass - ${state}`;
      tray.setToolTip(tooltip);
    },
    getTooltip: () => tooltip,
    destroy: () => tray.destroy(),
  };
}
