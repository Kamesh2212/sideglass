import type { ExportFormat } from '../../shared/conversations';
import type { Session, SessionSegment } from '../../shared/sessions';

const UNTITLED = 'Untitled session';
const UNREADABLE_TEXT = '[This line could not be read.]';

const titleOf = (s: Session) => (s.title === null || s.title === '' ? UNTITLED : s.title);

/** "You" for the microphone, "Others" for system audio, or the provider's own speaker label when it gave one. */
export function speakerLabel(segment: Pick<SessionSegment, 'source' | 'speaker'>): string {
  if (segment.speaker) return segment.speaker;
  return segment.source === 'microphone' ? 'You' : 'Others';
}

/** `mm:ss`, or `h:mm:ss` from one hour on. */
export function formatOffset(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const seconds = String(total % 60).padStart(2, '0');
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${String(minutes).padStart(2, '0')}:${seconds}`;
}

/** Markdown for a person to read: the title, the start time, then one line per segment. */
export function formatSessionMarkdown(session: Session, segments: SessionSegment[]): string {
  const parts = [`# ${titleOf(session).replace(/\s+/g, ' ')}`, `Started: ${new Date(session.startedAt).toISOString()}`];
  for (const s of segments) {
    const text = s.unreadable || s.text === null ? UNREADABLE_TEXT : s.text;
    parts.push(`**[${formatOffset(s.startMs)}] ${speakerLabel(s).replace(/\s+/g, ' ')}:** ${text}`);
  }
  return `${parts.join('\n\n')}\n`;
}

/** JSON with a fixed shape. It never contains keys or settings: only what `session` and `segments` hold. */
export function formatSessionJson(session: Session, segments: SessionSegment[], exportedAt: Date): string {
  return `${JSON.stringify(
    {
      format: 'sideglass-session',
      version: 1,
      exportedAt: exportedAt.toISOString(),
      session: {
        id: session.id,
        title: session.title,
        status: session.status,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
      },
      segments: segments.map((s) => ({
        seq: s.seq,
        source: s.source,
        speaker: s.speaker,
        text: s.text,
        startMs: s.startMs,
        endMs: s.endMs,
      })),
    },
    null,
    2,
  )}\n`;
}

export function formatSessionExport(
  format: ExportFormat,
  session: Session,
  segments: SessionSegment[],
  exportedAt: Date,
): string {
  return format === 'markdown'
    ? formatSessionMarkdown(session, segments)
    : formatSessionJson(session, segments, exportedAt);
}
