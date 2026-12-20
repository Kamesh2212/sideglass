import { describe, expect, it } from 'vitest';
import { restoreBounds, toggleAction, type DisplayLike, windowBackground } from '../../src/main/window-bounds';

const d = (x: number, y: number, width: number, height: number): DisplayLike => ({ workArea: { x, y, width, height } });
const main = d(0, 0, 1920, 1040);

describe('restoreBounds', () => {
  it('keeps a normal saved position and size', () => {
    const saved = { x: 100, y: 80, width: 500, height: 700 };
    expect(restoreBounds(saved, [main], main)).toEqual(saved);
  });

  it('centres a default window on the primary display when nothing is saved', () => {
    expect(restoreBounds(null, [main], main)).toEqual({ x: 750, y: 200, width: 420, height: 640 });
  });

  it('centres on the primary display when the saved display is gone', () => {
    const r = restoreBounds({ x: 2500, y: 100, width: 420, height: 640 }, [main], main);
    expect(r).toEqual({ x: 750, y: 200, width: 420, height: 640 });
  });

  it('keeps a position on a display with negative coordinates', () => {
    const left = d(-1280, -200, 1280, 1024);
    const saved = { x: -1000, y: -150, width: 420, height: 640 };
    expect(restoreBounds(saved, [main, left], main)).toEqual(saved);
  });

  it('is correct when the primary display is not the first one', () => {
    const left = d(-1280, 0, 1280, 1024);
    const saved = { x: -900, y: 10, width: 420, height: 640 };
    expect(restoreBounds(saved, [left, main], main)).toEqual(saved);
  });

  describe('barely visible', () => {
    const w = { width: 420, height: 640 };
    it('accepts exactly 100 px at the right edge, refuses 99', () => {
      expect(restoreBounds({ x: 1820, y: 100, ...w }, [main], main).x).toBe(1820);
      expect(restoreBounds({ x: 1821, y: 100, ...w }, [main], main).x).toBe(750);
    });
    it('accepts exactly 100 px at the left edge, refuses 99', () => {
      expect(restoreBounds({ x: -320, y: 100, ...w }, [main], main).x).toBe(-320);
      expect(restoreBounds({ x: -321, y: 100, ...w }, [main], main).x).toBe(750);
    });
    it('needs the whole 40 px strip at the bottom: y = bottom - 40 is fine, one lower is not', () => {
      expect(restoreBounds({ x: 100, y: 1000, ...w }, [main], main).y).toBe(1000);
      expect(restoreBounds({ x: 100, y: 1001, ...w }, [main], main).y).toBe(200);
    });
    it('refuses a strip above the work area', () => {
      expect(restoreBounds({ x: 100, y: -1, ...w }, [main], main).y).toBe(200);
    });
    it('does not add pieces from two displays: 60 px on each is not enough', () => {
      const right = d(1920, 0, 50, 1040);
      expect(restoreBounds({ x: 1860, y: 100, width: 320, height: 640 }, [main, right], main).x).toBe(800);
    });
  });

  it('raises a too-small size to the minimum', () => {
    const r = restoreBounds({ x: 100, y: 100, width: 100, height: 100 }, [main], main);
    expect(r).toEqual({ x: 100, y: 100, width: 320, height: 360 });
  });

  it('caps a size larger than the work area', () => {
    const r = restoreBounds({ x: 0, y: 0, width: 5000, height: 4000 }, [main], main);
    expect(r).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
  });

  it('still returns a result when no display overlaps and the list is empty', () => {
    const r = restoreBounds({ x: 9000, y: 9000, width: 420, height: 640 }, [], main);
    expect(r).toEqual({ x: 750, y: 200, width: 420, height: 640 });
  });
});

describe('toggleAction', () => {
  const table: [boolean, boolean, boolean, 'show' | 'hide'][] = [
    [false, false, false, 'show'],
    [false, false, true, 'show'],
    [false, true, false, 'show'],
    [false, true, true, 'show'],
    [true, true, false, 'show'],
    [true, true, true, 'show'],
    [true, false, false, 'show'],
    [true, false, true, 'hide'],
  ];
  it.each(table)('visible=%s minimised=%s focused=%s -> %s', (visible, minimised, focused, expected) => {
    expect(toggleAction({ visible, minimised, focused })).toBe(expected);
  });
});

describe('windowBackground', () => {
  it('is dark in dark mode, so there is no white flash', () => {
    expect(windowBackground(true)).toBe('#171717');
    expect(windowBackground(false)).toBe('#ffffff');
  });
});
