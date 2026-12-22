import type { Conversation, ExportFormat, Message } from '../../shared/conversations';

const UNTITLED = 'Untitled conversation';
const UNREADABLE_TEXT = '[This message could not be read.]';
const MAX_FILE_NAME = 80;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

const titleOf = (c: Conversation) => (c.title === null || c.title === '' ? UNTITLED : c.title);

function headingOf(m: Message): string {
  if (m.role === 'user') return 'You';
  return m.model ?? 'Assistant';
}

function noteOf(m: Message): string | null {
  if (m.status === 'failed') return '*This reply failed.*';
  if (m.status === 'stopped') return '*This reply was stopped before it finished.*';
  if (m.status === 'streaming') return '*This reply was still being written.*';
  return null;
}

/** Markdown for a person to read: the title, then each message under "You" or the model's name. */
export function formatMarkdown(conversation: Conversation, messages: Message[]): string {
  const parts = [`# ${titleOf(conversation).replace(/\s+/g, ' ')}`];
  for (const m of messages) {
    const text = m.unreadable || m.text === null ? UNREADABLE_TEXT : m.text;
    const note = noteOf(m);
    parts.push(`## ${headingOf(m).replace(/\s+/g, ' ')}\n\n${text}${note ? `\n\n${note}` : ''}`);
  }
  return `${parts.join('\n\n')}\n`;
}

/** JSON with a fixed shape. It never contains keys or settings: only what `conversation` and `messages` hold. */
export function formatJson(conversation: Conversation, messages: Message[], exportedAt: Date): string {
  return `${JSON.stringify(
    {
      format: 'sideglass-conversation',
      version: 1,
      exportedAt: exportedAt.toISOString(),
      conversation: {
        id: conversation.id,
        title: conversation.title,
        provider: conversation.provider,
        model: conversation.model,
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt,
      },
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.text,
        status: m.status,
        provider: m.provider,
        model: m.model,
        createdAt: m.createdAt,
      })),
    },
    null,
    2,
  )}\n`;
}

export function formatExport(
  format: ExportFormat,
  conversation: Conversation,
  messages: Message[],
  exportedAt: Date,
): string {
  return format === 'markdown'
    ? formatMarkdown(conversation, messages)
    : formatJson(conversation, messages, exportedAt);
}

export const EXPORT_EXTENSION: Record<ExportFormat, string> = { markdown: 'md', json: 'json' };

/** A file name (without extension) that is valid on Windows: no `<>:"/\|?*`, no control characters, 80 characters at most. */
export function safeFileName(title: string | null): string {
  // eslint-disable-next-line no-control-regex
  let name = (title ?? '').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ');
  name = name.replace(/\s+/g, ' ').trim().slice(0, MAX_FILE_NAME);
  name = name.replace(/[. ]+$/, '');
  if (name === '') return 'conversation';
  return RESERVED.test(name) ? `${name}_` : name;
}
