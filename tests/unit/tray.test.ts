import { describe, expect, it, vi } from 'vitest';
import { buildTrayMenuTemplate, createTray } from '../../src/main/tray';

describe('tray', () => {
  it('menu: Show Sideglass, Settings, separator, Quit, each calling its action', () => {
    const actions = {
      show: vi.fn(),
      openSettings: vi.fn(),
      quit: vi.fn(),
      isClickThrough: vi.fn(() => false),
      setClickThrough: vi.fn(),
    };
    const menu = buildTrayMenuTemplate(actions);
    expect(menu.map((i) => i.label ?? i.type)).toEqual([
      'Show Sideglass',
      'Settings',
      'Click-through',
      'separator',
      'Quit',
    ]);
    for (const item of menu) (item.click as (() => void) | undefined)?.();
    expect(actions.show).toHaveBeenCalledTimes(1);
    expect(actions.openSettings).toHaveBeenCalledTimes(1);
    expect(actions.quit).toHaveBeenCalledTimes(1);
  });

  it('Click-through is a checkbox that shows the state and switches it the other way (issue 23)', () => {
    let on = false;
    const actions = {
      show: vi.fn(),
      openSettings: vi.fn(),
      quit: vi.fn(),
      isClickThrough: () => on,
      setClickThrough: vi.fn((next: boolean) => void (on = next)),
    };
    const item = () => buildTrayMenuTemplate(actions).find((i) => i.label === 'Click-through')!;
    expect(item()).toMatchObject({ type: 'checkbox', checked: false });
    (item().click as () => void)();
    expect(actions.setClickThrough).toHaveBeenLastCalledWith(true);
    expect(item().checked).toBe(true);
    (item().click as () => void)();
    expect(actions.setClickThrough).toHaveBeenLastCalledWith(false);
  });

  it('refresh builds the menu again with the current state', () => {
    let on = false;
    const instance = { setToolTip: vi.fn(), setContextMenu: vi.fn(), on: vi.fn(), destroy: vi.fn() };
    const actions = {
      show: vi.fn(),
      openSettings: vi.fn(),
      quit: vi.fn(),
      isClickThrough: () => on,
      setClickThrough: vi.fn(),
    };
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
    on = true;
    handle.refresh();
    const menus = instance.setContextMenu.mock.calls.map((c) => c[0] as { label?: string; checked?: boolean }[]);
    expect(menus).toHaveLength(2);
    expect(menus[0]!.find((i) => i.label === 'Click-through')!.checked).toBe(false);
    expect(menus[1]!.find((i) => i.label === 'Click-through')!.checked).toBe(true);
  });

  it('sets the tooltip and menu, shows on left click, and destroys', () => {
    const handlers = new Map<string, () => void>();
    const instance = {
      setToolTip: vi.fn(),
      setContextMenu: vi.fn(),
      on: vi.fn((e: string, h: () => void) => void handlers.set(e, h)),
      destroy: vi.fn(),
    };
    const actions = {
      show: vi.fn(),
      openSettings: vi.fn(),
      quit: vi.fn(),
      isClickThrough: vi.fn(() => false),
      setClickThrough: vi.fn(),
    };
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
