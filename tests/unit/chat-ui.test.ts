import { describe, expect, it } from 'vitest';
import { ACTION_LABELS, describeError } from '../../src/renderer/components/chat/error-notice';
import { groupModels } from '../../src/renderer/components/chat/ModelSelect';
import { FOLLOW_THRESHOLD_PX, isNearBottom } from '../../src/renderer/components/chat/MessageList';
import { errorAction } from '../../src/shared/chat';
import { ERROR_CODES } from '../../src/shared/errors';
import { PROVIDER_IDS } from '../../src/shared/providers';

describe('describeError (AC4)', () => {
  for (const provider of [...PROVIDER_IDS, null]) {
    it.each(ERROR_CODES)(`%s has text and the action from errorAction (${provider ?? 'no provider'})`, (code) => {
      const notice = describeError(code, provider);
      expect(notice.text.length).toBeGreaterThan(5);
      expect(notice.text).not.toMatch(/undefined|null|\[object/);
      const kind = errorAction(code);
      if (kind === 'none') expect(notice.action).toBeNull();
      else expect(notice.action).toEqual({ kind, label: ACTION_LABELS[kind] });
    });
  }

  it('busy shows its text with no action', () => {
    expect(describeError('busy', 'openai')).toEqual({
      text: 'This conversation is already waiting for a reply.',
      action: null,
    });
  });

  it('maps the documented codes to the documented actions', () => {
    expect(describeError('rate_limited', 'openai').action?.kind).toBe('retry');
    expect(describeError('invalid_key', 'anthropic').action?.kind).toBe('settings');
    expect(describeError('model_unavailable', 'anthropic').action?.kind).toBe('model');
    expect(describeError('context_too_long', 'anthropic').action?.kind).toBe('new_chat');
  });
});

describe('scroll follow', () => {
  it('follows within the threshold and stops beyond it', () => {
    const at = (distance: number) => ({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 - distance });
    expect(isNearBottom(at(0))).toBe(true);
    expect(isNearBottom(at(FOLLOW_THRESHOLD_PX))).toBe(true);
    expect(isNearBottom(at(FOLLOW_THRESHOLD_PX + 1))).toBe(false);
  });
});

describe('groupModels', () => {
  const info = (id: string) => ({ id, name: id, contextWindow: null, maxOutputTokens: null });
  it('groups by provider and keeps a chosen model the list lacks', () => {
    const groups = groupModels(
      { anthropic: [info('a1')], openai: [info('o1')] },
      { provider: 'openai', model: 'custom' },
    );
    expect(groups.map((g) => [g.provider, g.models.map((m) => m.id)])).toEqual([
      ['openai', ['custom', 'o1']],
      ['anthropic', ['a1']],
    ]);
  });
  it('shows the chosen model while the lists are still loading', () => {
    expect(groupModels({}, { provider: 'anthropic', model: 'claude-opus-5-5' })).toHaveLength(1);
  });
});
