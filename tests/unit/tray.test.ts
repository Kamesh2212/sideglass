import { describe, expect, it, vi } from 'vitest';
import { buildTrayMenuTemplate, createTray } from '../../src/main/tray';

describe('tray', () => {
  it('menu: Show Sideglass, Settings, separator, Quit, each calling its action', () => {
    const actions = { show: vi.fn(), openSettings: vi.fn(), quit: vi.fn() };
    const menu = buildTrayMenuTemplate(actions);
    expect(menu.map((i) => i.label ?? i.type)).toEqual(['Show Sideglass', 'Settings', 'separator', 'Quit']);
    for (const item of menu) (item.click as (() => void) | undefined)?.();
    expect(actions.show).toHaveBeenCalledTimes(1);
    expect(actions.openSettings).toHaveBeenCalledTimes(1);
    expect(actions.quit).toHaveBeenCalledTimes(1);
  });

  it('sets the tooltip and menu, shows on left click, and destroys', () => {
    const handlers = new Map<string, () => void>();
    const instance = {
      setToolTip: vi.fn(),
      setContextMenu: vi.fn(),
      on: vi.fn((e: string, h: () => void) => void handlers.set(e, h)),
      destroy: vi.fn(),
    };
    const actions = { show: vi.fn(), openSettings: vi.fn(), quit: vi.fn() };
    const handle = createTray(
      {
        Tray: function () {
          return instance;
        } as never,
        Menu: { buildFromTemplate: (t) => t as never },
        icon: {} as never,
      },
      actions,
    );
    expect(instance.setToolTip).toHaveBeenCalledWith('Sideglass');
    handlers.get('click')!();
    expect(actions.show).toHaveBeenCalled();
    handle.destroy();
    expect(instance.destroy).toHaveBeenCalled();
  });
});

describe('icon files', () => {
  it('come from resources when packaged and from the project folder otherwise', async () => {
    const { assetPath, TRAY_ICON } = await import('../../src/main/assets');
    const base = { resourcesPath: 'R', appPath: 'A' };
    expect(assetPath({ ...base, isPackaged: true }, TRAY_ICON).replaceAll('\\', '/')).toBe('R/assets/tray.png');
    expect(assetPath({ ...base, isPackaged: false }, TRAY_ICON).replaceAll('\\', '/')).toBe('A/assets/tray.png');
  });
});
