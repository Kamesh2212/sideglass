/** Pure shortcut parsing. Accelerators use Electron's names, in the order Control, Alt, Shift, Super, key. */
import type { SettingKey } from './settings';

/** Every global shortcut the app has. Each has one setting, a label and a default (in `DEFAULT_SETTINGS`). */
export const SHORTCUT_NAMES = [
  'toggleWindow',
  'toggleClickThrough',
  'moveUp',
  'moveDown',
  'moveLeft',
  'moveRight',
  'scrollUp',
  'scrollDown',
  'askScreen',
] as const;
export type ShortcutName = (typeof SHORTCUT_NAMES)[number];

export const SHORTCUT_SETTING = {
  toggleWindow: 'shortcut',
  toggleClickThrough: 'clickThroughShortcut',
  moveUp: 'moveUpShortcut',
  moveDown: 'moveDownShortcut',
  moveLeft: 'moveLeftShortcut',
  moveRight: 'moveRightShortcut',
  scrollUp: 'scrollUpShortcut',
  scrollDown: 'scrollDownShortcut',
  askScreen: 'askScreenShortcut',
} as const satisfies Record<ShortcutName, SettingKey>;

export const SHORTCUT_LABELS: Record<ShortcutName, string> = {
  toggleWindow: 'Show or hide',
  toggleClickThrough: 'Click-through on or off',
  moveUp: 'Move window up',
  moveDown: 'Move window down',
  moveLeft: 'Move window left',
  moveRight: 'Move window right',
  scrollUp: 'Scroll answer up',
  scrollDown: 'Scroll answer down',
  askScreen: 'Ask about the screen',
};

const MODIFIER_ALIASES: Record<string, 'Control' | 'Alt' | 'Shift' | 'Super'> = {
  control: 'Control',
  ctrl: 'Control',
  alt: 'Alt',
  shift: 'Shift',
  super: 'Super',
  win: 'Super',
  windows: 'Super',
  meta: 'Super',
};
const MODIFIER_ORDER = ['Control', 'Alt', 'Shift', 'Super'] as const;

const NAMED_KEYS = ['Space', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PageUp', 'PageDown', 'Insert'] as const;
const KEY_ALIASES: Record<string, string> = {
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  pgup: 'PageUp',
  pgdn: 'PageDown',
  pagedown: 'PageDown',
  pageup: 'PageUp',
};

/** Global shortcuts that would break other applications. */
const REFUSED = new Set(['Alt+F4', 'Control+C', 'Control+V', 'Control+X', 'Control+A', 'Control+Z']);

function normaliseKey(raw: string): string | null {
  const lower = raw.toLowerCase();
  if (/^[a-z0-9]$/.test(lower)) return lower.toUpperCase();
  const fn = /^f([1-9]|1\d|2[0-4])$/.exec(lower);
  if (fn) return `F${fn[1]}`;
  const alias = KEY_ALIASES[lower];
  if (alias) return alias;
  return NAMED_KEYS.find((k) => k.toLowerCase() === lower) ?? null;
}

/** A normalised accelerator, or null if the text is not an allowed shortcut. */
export function parseShortcut(text: string): string | null {
  if (typeof text !== 'string' || text.length > 64) return null;
  const parts = text.split('+').map((p) => p.trim());
  if (parts.some((p) => p === '')) return null;
  const modifiers = new Set<string>();
  let key: string | null = null;
  for (const part of parts) {
    const modifier = MODIFIER_ALIASES[part.toLowerCase()];
    if (modifier) {
      if (modifiers.has(modifier)) return null;
      modifiers.add(modifier);
      continue;
    }
    if (key !== null) return null;
    key = normaliseKey(part);
    if (key === null) return null;
  }
  if (key === null) return null;
  if (!modifiers.has('Control') && !modifiers.has('Alt') && !modifiers.has('Super')) return null;
  const accelerator = [...MODIFIER_ORDER.filter((m) => modifiers.has(m)), key].join('+');
  return REFUSED.has(accelerator) ? null : accelerator;
}

export interface KeyEventLike {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

const CODE_KEYS: Record<string, string> = {
  Space: 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
};

/** From a key event, using `code` so the result does not depend on the keyboard layout. Null if not allowed. */
export function shortcutFromKeyEvent(event: KeyEventLike): string | null {
  const code = event.code;
  let key: string | undefined = CODE_KEYS[code];
  const letter = /^Key([A-Z])$/.exec(code);
  const digit = /^Digit([0-9])$/.exec(code);
  const fn = /^F([1-9]|1\d|2[0-4])$/.exec(code);
  if (letter) key = letter[1];
  else if (digit) key = digit[1];
  else if (fn) key = code;
  if (!key) return null;
  const parts: string[] = [];
  if (event.ctrlKey) parts.push('Control');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push('Super');
  parts.push(key);
  return parseShortcut(parts.join('+'));
}
