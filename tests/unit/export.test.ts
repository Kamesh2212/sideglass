import { describe, expect, it } from 'vitest';
import { formatJson, formatMarkdown, safeFileName } from '../../src/services/chat/export';
import type { Conversation, Message } from '../../src/shared/conversations';

const conversation: Conversation = {
  id: 'c1',
  title: 'Plan the trip',
  unreadable: false,
  provider: 'anthropic',
  model: 'claude-opus-5-5',
  createdAt: 1,
  updatedAt: 2,
};
const msg = (over: Partial<Message>): Message => ({
  id: 'm1',
  conversationId: 'c1',
  seq: 1,
  role: 'user',
  text: 'Hello',
  unreadable: false,
  status: 'complete',
  provider: null,
  model: null,
  errorCode: null,
  stopReason: null,
  knowledgeRefs: [],
  createdAt: 10,
  ...over,
});

describe('formatMarkdown', () => {
  it('writes the title, You and the model name, with notes for failed and stopped replies', () => {
    const text = formatMarkdown(conversation, [
      msg({}),
      msg({ id: 'm2', seq: 2, role: 'assistant', text: 'Hi', provider: 'anthropic', model: 'claude-opus-5-5' }),
      msg({ id: 'm3', seq: 3, role: 'assistant', text: 'Par', status: 'stopped', model: 'gpt-6.2-sol' }),
      msg({ id: 'm4', seq: 4, role: 'assistant', text: '', status: 'failed', model: 'gpt-6.2-sol' }),
    ]);
    expect(text).toBe(
      [
        '# Plan the trip',
        '## You\n\nHello',
        '## claude-opus-5-5\n\nHi',
        '## gpt-6.2-sol\n\nPar\n\n*This reply was stopped before it finished.*',
        '## gpt-6.2-sol\n\n\n\n*This reply failed.*',
      ].join('\n\n') + '\n',
    );
  });
  it('copes with an unreadable title and message', () => {
    const text = formatMarkdown({ ...conversation, title: null, unreadable: true }, [
      msg({ text: null, unreadable: true }),
    ]);
    expect(text).toContain('# Untitled conversation');
    expect(text).toContain('could not be read');
  });
});

describe('formatJson', () => {
  it('has the fixed shape and no keys or settings', () => {
    const parsed = JSON.parse(formatJson(conversation, [msg({})], new Date('2026-12-22T00:00:00Z')));
    expect(parsed).toEqual({
      format: 'sideglass-conversation',
      version: 1,
      exportedAt: '2026-12-22T00:00:00.000Z',
      conversation: {
        id: 'c1',
        title: 'Plan the trip',
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        createdAt: 1,
        updatedAt: 2,
      },
      messages: [
        { id: 'm1', role: 'user', content: 'Hello', status: 'complete', provider: null, model: null, createdAt: 10 },
      ],
    });
  });
});

describe('safeFileName', () => {
  it('strips Windows-invalid characters and limits the length', () => {
    expect(safeFileName('a<b>c:d"e/f\\g|h?i*j')).toBe('a b c d e f g h i j');
    expect(safeFileName('x'.repeat(200))).toHaveLength(80);
    expect(safeFileName('tab\there\u0001')).toBe('tab here');
  });
  it('falls back for empty, dotted and reserved names', () => {
    expect(safeFileName(null)).toBe('conversation');
    expect(safeFileName('  ??  ')).toBe('conversation');
    expect(safeFileName('...')).toBe('conversation');
    expect(safeFileName('CON')).toBe('CON_');
    expect(safeFileName('report. ')).toBe('report');
  });
});
