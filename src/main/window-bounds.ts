/** Pure window geometry. No Electron import: displays are passed in, so this is tested in plain Node. */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayLike {
  workArea: Rect;
}

export const DEFAULT_SIZE = { width: 420, height: 640 } as const;
export const MIN_SIZE = { width: 320, height: 360 } as const;
/** The part of the top edge that must stay reachable, so the window can always be dragged back. */
export const GRAB_STRIP = { width: 100, height: 40 } as const;

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { width: Math.max(0, width), height: Math.max(0, height) };
}

function centred(size: { width: number; height: number }, area: Rect): Rect {
  return {
    x: Math.round(area.x + (area.width - size.width) / 2),
    y: Math.round(area.y + (area.height - size.height) / 2),
    ...size,
  };
}

/**
 * Bounds to use when creating the window. The size is raised to the minimum and capped to the work area. The position
 * is kept only if at least 100 x 40 px of the top 40 px strip is inside one display's work area; otherwise the window
 * is centred on the primary display. Displays may have negative coordinates.
 */
export function restoreBounds(saved: Rect | null, displays: readonly DisplayLike[], primary: DisplayLike): Rect {
  const cap = (size: { width: number; height: number }, area: Rect) => ({
    width: Math.min(Math.max(size.width, MIN_SIZE.width), Math.max(area.width, 1)),
    height: Math.min(Math.max(size.height, MIN_SIZE.height), Math.max(area.height, 1)),
  });
  if (!saved) return centred(cap(DEFAULT_SIZE, primary.workArea), primary.workArea);

  const strip: Rect = {
    x: saved.x,
    y: saved.y,
    width: Math.max(saved.width, MIN_SIZE.width),
    height: GRAB_STRIP.height,
  };
  const home = [primary, ...displays].find((d) => {
    const o = overlap(strip, d.workArea);
    return o.width >= GRAB_STRIP.width && o.height >= GRAB_STRIP.height;
  });
  if (!home) return centred(cap(saved, primary.workArea), primary.workArea);

  const size = cap(saved, home.workArea);
  return { x: saved.x, y: saved.y, ...size };
}

/** Height of the compact bar. The width is kept. */
export const COMPACT_HEIGHT = 64;

/** The bar for a window: same place and width, bar height. */
export function barBounds(rect: Rect): Rect {
  return { ...rect, height: COMPACT_HEIGHT };
}

/** The full-size window again, from the bar's top edge, moved up if it would run past the bottom of the work area. */
export function fullBounds(
  bar: Rect,
  fullHeight: number,
  displays: readonly DisplayLike[],
  primary: DisplayLike,
): Rect {
  return clampToWorkArea({ ...bar, height: fullHeight }, displays, primary);
}

/** What to save as the window bounds: always the full size, also while the window is only a bar. */
export function boundsToSave(current: Rect, fullHeight: number, isBar: boolean): Rect {
  return isBar ? { ...current, height: fullHeight } : current;
}

/** How far a move shortcut moves the window, in pixels. */
export const MOVE_STEP = 40;
export type Direction = 'up' | 'down' | 'left' | 'right';

/** The display whose work area the rectangle overlaps most; the primary one when it overlaps none. */
function homeDisplay(rect: Rect, displays: readonly DisplayLike[], primary: DisplayLike): DisplayLike {
  let best = primary;
  let bestArea = 0;
  for (const display of [primary, ...displays]) {
    const o = overlap(rect, display.workArea);
    const area = o.width * o.height;
    if (area > bestArea) {
      best = display;
      bestArea = area;
    }
  }
  return best;
}

/** Moves the rectangle the least needed to lie inside `area`. A rectangle larger than the area is pinned to its top left. */
function fitInside(rect: Rect, area: Rect): Rect {
  const x = Math.max(area.x, Math.min(rect.x, area.x + area.width - rect.width));
  const y = Math.max(area.y, Math.min(rect.y, area.y + area.height - rect.height));
  return { ...rect, x, y };
}

/** Keeps the whole rectangle inside the work area of the display it is mostly on. */
export function clampToWorkArea(rect: Rect, displays: readonly DisplayLike[], primary: DisplayLike): Rect {
  return fitInside(rect, homeDisplay(rect, displays, primary).workArea);
}

/** One step in a direction, never leaving the work area of the display the window is on. The size does not change. */
export function moveBounds(
  rect: Rect,
  direction: Direction,
  displays: readonly DisplayLike[],
  primary: DisplayLike,
  step: number = MOVE_STEP,
): Rect {
  const area = homeDisplay(rect, displays, primary).workArea;
  const moved = {
    ...rect,
    x: rect.x + (direction === 'left' ? -step : direction === 'right' ? step : 0),
    y: rect.y + (direction === 'up' ? -step : direction === 'down' ? step : 0),
  };
  return fitInside(moved, area);
}

export interface ToggleState {
  visible: boolean;
  minimised: boolean;
  focused: boolean;
}

/** Section 7: hidden, minimised or unfocused -> show and focus; visible and focused -> hide. */
export function toggleAction(state: ToggleState): 'show' | 'hide' {
  return state.visible && !state.minimised && state.focused ? 'hide' : 'show';
}

/** The colour shown before the page has painted; it matches the page, so dark mode has no white flash. */
export function windowBackground(dark: boolean): string {
  return dark ? '#171717' : '#ffffff';
}
