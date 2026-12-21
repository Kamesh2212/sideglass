import { isValidElement, createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Markdown, MarkdownLink, httpsUrl } from '../../src/renderer/components/Markdown';

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

describe('Markdown safety', () => {
  it('drops <script> and raw HTML', () => {
    const out = html('hi <script>alert(1)</script> <b onclick="x()">bold</b> <iframe src="https://e.com"></iframe>');
    expect(out).not.toMatch(/<script|<iframe|onclick|<b[ >]/i);
  });

  it('never renders an <img>, whatever the source', () => {
    for (const text of [
      '![cat](http://evil.example/a.png)',
      '![cat](https://e.com/a.png)',
      '<img src=http://e.com/x>',
    ]) {
      const out = html(text);
      expect(out).not.toMatch(/<img| src="|evil\.example/i);
    }
    expect(html('![a cat](http://e.com/a.png)')).toContain('[image: a cat]');
  });

  it.each([
    '[x](javascript:alert(1))',
    '[x](JaVaScRiPt:alert(1))',
    '[x](http://example.com)',
    '[x](file:///C:/Windows/win.ini)',
    '[x](data:text/html,hi)',
    '[x](ftp://example.com)',
    '[x](mailto:a@b.c)',
    '<a href="javascript:alert(1)">x</a>',
    'http://example.com',
  ])('renders %s with no link and no address', (text) => {
    const out = html(text);
    expect(out).not.toMatch(/<a[ >]|href=|data-url|<button/i);
  });

  it('renders an https link as a button that carries no href', () => {
    const out = html('[docs](https://example.com/a?b=1)');
    expect(out).toContain('<button');
    expect(out).toContain('data-url="https://example.com/a?b=1"');
    expect(out).not.toMatch(/href=|<a[ >]/);
    expect(out).toContain('>docs<');
  });

  it('renders normal Markdown and GFM tables', () => {
    const out = html('**bold** and `code`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n- two');
    expect(out).toMatch(/<strong>bold<\/strong>/);
    expect(out).toContain('<table');
    expect(out).toContain('<li>one</li>');
  });
});

describe('httpsUrl', () => {
  it('accepts only https', () => {
    expect(httpsUrl('https://example.com')).toBe('https://example.com/');
    for (const bad of [
      'http://a.b',
      'javascript:1',
      'file:///x',
      '',
      undefined,
      'x',
      'https://a.b/' + 'a'.repeat(2100),
    ])
      expect(httpsUrl(bad)).toBeNull();
  });
});

describe('MarkdownLink click', () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it('an https link calls app.openExternal with the address', () => {
    const openExternal = vi.fn().mockResolvedValue({ ok: true, value: undefined });
    (globalThis as unknown as { window: unknown }).window = { sideglass: { app: { openExternal } } };
    const element = MarkdownLink({ href: 'https://example.com/x', children: 'x' }) as ReactElement<{
      onClick: () => void;
    }>;
    expect(isValidElement(element)).toBe(true);
    element.props.onClick();
    expect(openExternal).toHaveBeenCalledWith('https://example.com/x');
  });

  it('other links have no click handler', () => {
    for (const href of ['http://example.com', 'javascript:1', undefined]) {
      const element = MarkdownLink({ href, children: 'x' }) as ReactElement<{ onClick?: () => void }>;
      expect(element.props.onClick).toBeUndefined();
    }
  });
});
