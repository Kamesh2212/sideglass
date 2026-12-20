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

/** Placeholder icon (issue 11 replaces it): a blue disc with a white ring, readable on light and dark taskbars. */
export const PLACEHOLDER_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAhklEQVR4nO3WwQ2AMAxD0SzDZIzPEHBvITiOIVVVSz3CfwcqYbYW2AmuLCyHtC/c9gM6EggT9iC/x2mEMk4h1PEWURKHEaWA7FVLI9AXvW1uALoFmBdQ/hEOAXiCRJ/rAAwietz4EIAvEVDcRvghUSPCcSWCjt8hMleUinsQdOkwC5GHp94FgEioghsrGgAAAAAASUVORK5CYII=';

export function createTray(deps: TrayDeps, actions: TrayActions): TrayHandle {
  const tray = new deps.Tray(deps.icon);
  tray.setToolTip('Sideglass');
  tray.setContextMenu(deps.Menu.buildFromTemplate(buildTrayMenuTemplate(actions)));
  tray.on('click', () => actions.show());
  // The caller keeps this handle for the life of the app, so the tray is not garbage collected.
  return { destroy: () => tray.destroy() };
}
