import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../src/renderer/styles/index.css', import.meta.url), 'utf8');

/** Colour variables of one block, for example `:root {` or `:root.dark {`. */
function palette(selector: string): Record<string, string> {
  const block = new RegExp(`${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--sg-([a-z]+):\s*(#[0-9a-f]{6})/gi)) out[m[1] ?? ''] = m[2] ?? '';
  return out;
}

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

describe('theme palette (WCAG AA)', () => {
  it('computes known ratios', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast('#777777', '#ffffff')).toBeLessThan(4.5);
  });

  for (const [name, selector] of [
    ['light', ':root'],
    ['dark', ':root.dark'],
  ] as const) {
    it(`every text colour has at least 4.5:1 on the ${name} background`, () => {
      const p = palette(selector);
      expect(Object.keys(p).sort()).toEqual(['accent', 'bg', 'danger', 'fg', 'muted']);
      for (const text of ['fg', 'muted', 'accent', 'danger']) {
        expect(contrast(p[text] ?? '#000000', p.bg ?? '#000000'), `${name} ${text}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
