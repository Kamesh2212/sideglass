import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Markdown, textOf } from '../../src/renderer/components/Markdown';
import { modeProblem } from '../../src/renderer/components/ModesSettings';
import { modeNameOf, selectedModeOf, useModesStore } from '../../src/renderer/stores/modes-store';
import { fail, ok } from '../../src/shared/errors';
import type { Mode, ModeInput } from '../../src/shared/modes';

const mode = (id: string, over: Partial<Mode> = {}): Mode => ({
  id,
  name: id,
  description: '',
  instructions: 'x',
  detail: 'balanced',
  tone: 'natural',
  layout: 'general',
  language: null,
  hintOnly: false,
  useKnowledge: false,
  isBuiltin: false,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});
const input: ModeInput = {
  name: 'N',
  description: '',
  instructions: '',
  detail: 'brief',
  tone: 'natural',
  layout: 'general',
  language: null,
  hintOnly: false,
  useKnowledge: false,
};

describe('mode helpers', () => {
  const modes = [mode('general'), mode('coding'), mode('mine')];
  it('selectedModeOf falls back to the default mode, then to the first one', () => {
    expect(selectedModeOf(modes, 'coding')?.id).toBe('coding');
    expect(selectedModeOf(modes, 'gone')?.id).toBe('general');
    expect(selectedModeOf(modes, undefined)?.id).toBe('general');
    expect(selectedModeOf([mode('x')], 'gone')?.id).toBe('x');
    expect(selectedModeOf([], 'general')).toBeNull();
  });
  it('modeNameOf is null when unknown', () => {
    expect(modeNameOf([mode('a', { name: 'Alpha' })], 'a')).toBe('Alpha');
    expect(modeNameOf([mode('a')], 'b')).toBeNull();
    expect(modeNameOf([mode('a')], null)).toBeNull();
  });
  it('modeProblem checks the name and the instructions length', () => {
    expect(modeProblem(input)).toBeNull();
    expect(modeProblem({ ...input, name: '  ' })).toMatch(/name/);
    expect(modeProblem({ ...input, name: 'x'.repeat(61) })).toMatch(/60/);
    expect(modeProblem({ ...input, instructions: 'x'.repeat(4001) })).toMatch(/4,000/);
    expect(modeProblem({ ...input, instructions: 'x'.repeat(4000) })).toBeNull();
  });
});

describe('modes store', () => {
  const api = {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    duplicate: vi.fn(),
    onChanged: vi.fn(),
  };
  beforeEach(() => {
    vi.resetAllMocks();
    (globalThis as unknown as { window: unknown }).window = { sideglass: { modes: api } };
    useModesStore.setState({ modes: [], loaded: false, error: null });
    api.list.mockResolvedValue(ok([mode('general')]));
  });

  it('loads on init and reloads when main says the list changed', async () => {
    let changed: () => void = () => undefined;
    api.onChanged.mockImplementation((l: () => void) => ((changed = l), () => undefined));
    useModesStore.getState().init();
    await vi.waitFor(() => expect(useModesStore.getState().loaded).toBe(true));
    api.list.mockResolvedValue(ok([mode('general'), mode('b')]));
    changed();
    await vi.waitFor(() => expect(useModesStore.getState().modes).toHaveLength(2));
  });

  it('returns null and reloads after a change, or the error text without reloading', async () => {
    api.create.mockResolvedValue(ok(mode('c')));
    expect(await useModesStore.getState().create(input)).toBeNull();
    expect(api.list).toHaveBeenCalledTimes(1);
    api.delete.mockResolvedValue(fail('invalid_request', 'Built-in modes cannot be changed or deleted.'));
    expect(await useModesStore.getState().remove('general')).toBe('Built-in modes cannot be changed or deleted.');
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(useModesStore.getState().error).toMatch(/Built-in/);
    api.update.mockResolvedValue(ok(mode('c')));
    await useModesStore.getState().update('c', input);
    expect(api.update).toHaveBeenCalledWith({ id: 'c', ...input });
  });
});

describe('code block copy button (AC4, markup)', () => {
  const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));
  it('adds a Copy button and the language to every fenced block, and none to inline code', () => {
    const out = html('Text `inline`\n\n```go\nfmt.Println("x")\n```\n\n```\nplain\n```');
    expect(out.match(/data-testid="code-copy"/g)).toHaveLength(2);
    expect(out).toContain('data-testid="code-language">go<');
    expect(out).toContain('data-testid="code-language">code<');
    expect(out).toContain('fmt.Println');
  });
  it('textOf joins nested children', () => {
    expect(textOf(createElement('code', null, 'a', createElement('span', null, 'b'), 3, null, false))).toBe('ab3');
  });
});
