import { describe, expect, it } from 'vitest';
import { parseShortcut, shortcutFromKeyEvent } from '../../src/shared/shortcut';

describe('parseShortcut', () => {
  it('normalises case, aliases and order', () => {
    expect(parseShortcut('ctrl+space')).toBe('Control+Space');
    expect(parseShortcut('Shift + Alt + ctrl + k')).toBe('Control+Alt+Shift+K');
    expect(parseShortcut('win+f12')).toBe('Super+F12');
    expect(parseShortcut('Control+ArrowUp')).toBe('Control+Up');
    expect(parseShortcut('Alt+pgdn')).toBe('Alt+PageDown');
  });
  it('accepts every allowed key', () => {
    for (const k of [
      'A',
      'Z',
      '0',
      '9',
      'F1',
      'F24',
      'Space',
      'Up',
      'Down',
      'Left',
      'Right',
      'Home',
      'End',
      'PageUp',
      'PageDown',
      'Insert',
    ]) {
      expect(parseShortcut(`Control+Alt+${k}`)).toBe(`Control+Alt+${k}`);
    }
  });
  it('needs Control, Alt or Super', () => {
    expect(parseShortcut('Space')).toBeNull();
    expect(parseShortcut('Shift+K')).toBeNull();
    expect(parseShortcut('Shift+Alt+K')).toBe('Alt+Shift+K');
  });
  it('rejects bad text', () => {
    for (const bad of [
      '',
      '+',
      'Control+',
      'Control+Shift',
      'Control+A+B',
      'Control+Control+K',
      'Control+F25',
      'Control+Tab',
      'Control+Delete',
      'Control+é',
      'x'.repeat(65),
    ]) {
      expect(parseShortcut(bad), bad).toBeNull();
    }
  });
  it('refuses shortcuts that would break other programs', () => {
    for (const bad of ['Alt+F4', 'Control+C', 'control+v', 'Control+X', 'Control+A', 'Control+Z']) {
      expect(parseShortcut(bad), bad).toBeNull();
    }
    expect(parseShortcut('Control+Shift+C')).toBe('Control+Shift+C');
    expect(parseShortcut('Control+Alt+C')).toBe('Control+Alt+C');
  });
});

describe('shortcutFromKeyEvent', () => {
  const ev = (
    code: string,
    mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {},
  ) => ({
    code,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...mods,
  });
  it('uses the physical key, not the layout', () => {
    expect(shortcutFromKeyEvent(ev('KeyQ', { ctrlKey: true, shiftKey: true }))).toBe('Control+Shift+Q');
    expect(shortcutFromKeyEvent(ev('Digit5', { altKey: true }))).toBe('Alt+5');
    expect(shortcutFromKeyEvent(ev('Space', { ctrlKey: true }))).toBe('Control+Space');
    expect(shortcutFromKeyEvent(ev('ArrowLeft', { metaKey: true }))).toBe('Super+Left');
    expect(shortcutFromKeyEvent(ev('F13', { ctrlKey: true }))).toBe('Control+F13');
  });
  it('returns null for modifier-only, unsupported or refused combinations', () => {
    expect(shortcutFromKeyEvent(ev('ControlLeft', { ctrlKey: true }))).toBeNull();
    expect(shortcutFromKeyEvent(ev('Tab', { ctrlKey: true }))).toBeNull();
    expect(shortcutFromKeyEvent(ev('KeyK'))).toBeNull();
    expect(shortcutFromKeyEvent(ev('KeyC', { ctrlKey: true }))).toBeNull();
    expect(shortcutFromKeyEvent(ev('F4', { altKey: true }))).toBeNull();
  });
});
