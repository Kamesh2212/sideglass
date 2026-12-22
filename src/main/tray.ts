import type { Menu, MenuItemConstructorOptions, NativeImage, Tray } from 'electron';

export interface TrayActions {
  show(): void;
  openSettings(): void;
  quit(): void;
}

/** The tray menu as plain data, so its actions are tested without Electron. */
export function buildTrayMenuTemplate(actions: TrayActions): MenuItemConstructorOptions[] {
  return [
    { label: 'Show Sideglass', click: () => actions.show() },
    { label: 'Settings', click: () => actions.openSettings() },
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
  destroy(): void;
}

export function createTray(deps: TrayDeps, actions: TrayActions): TrayHandle {
  const tray = new deps.Tray(deps.icon);
  tray.setToolTip('Sideglass');
  tray.setContextMenu(deps.Menu.buildFromTemplate(buildTrayMenuTemplate(actions)));
  tray.on('click', () => actions.show());
  // The caller keeps this handle for the life of the app, so the tray is not garbage collected.
  return { destroy: () => tray.destroy() };
}
