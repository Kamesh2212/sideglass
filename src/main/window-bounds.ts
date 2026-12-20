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
