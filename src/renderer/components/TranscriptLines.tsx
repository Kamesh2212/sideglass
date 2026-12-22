import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { formatOffset, speakerLabel, type SessionPartial } from '../../shared/sessions';
import { isNearBottom } from './chat/MessageList';
import { secondaryButton } from './chat/styles';

export interface TranscriptLine {
  id: string;
  source: 'microphone' | 'system';
  speaker: string | null;
  text: string | null;
  startMs: number;
}

const UNREADABLE = '[This line could not be read.]';

/**
 * Final lines (time, speaker, text) and, below them, the lines being spoken now in muted text. Follows the bottom
 * like the chat until the user scrolls up. Read-only: used for the live session and for saved ones.
 */
export function TranscriptLines({
  lines,
  partials = [],
  label,
  testId,
}: {
  lines: TranscriptLine[];
  partials?: SessionPartial[];
  label: string;
  testId: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const scrollToEnd = useCallback(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const partialText = partials.map((p) => p.text).join('\n');
  useLayoutEffect(() => {
    if (following.current) scrollToEnd();
  }, [lines.length, partialText, scrollToEnd]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const near = isNearBottom(el);
    following.current = near;
    setShowJump(!near);
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        role="log"
        aria-label={label}
        data-testid={testId}
        tabIndex={0}
        onScroll={onScroll}
        className="h-full overflow-y-auto px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-700 dark:focus-visible:outline-blue-400"
      >
        <ul className="space-y-2 text-sm">
          {lines.map((line) => (
            <li key={line.id} data-testid="transcript-line" data-item-id={line.id} className="flex gap-2">
              <span className="w-12 shrink-0 text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
                {formatOffset(line.startMs)}
              </span>
              <span className="w-14 shrink-0 text-xs font-semibold">{speakerLabel(line)}</span>
              <span className="min-w-0 break-words whitespace-pre-wrap">{line.text ?? UNREADABLE}</span>
            </li>
          ))}
          {partials.map((p) => (
            <li
              key={`partial-${p.id}`}
              data-testid="transcript-partial"
              className="flex gap-2 text-neutral-600 dark:text-neutral-400"
            >
              <span className="w-12 shrink-0" />
              <span className="w-14 shrink-0 text-xs font-semibold">
                {speakerLabel({ source: p.source, speaker: p.speaker })}
              </span>
              <span className="min-w-0 break-words whitespace-pre-wrap italic">{p.text}</span>
            </li>
          ))}
        </ul>
      </div>
      {showJump && (
        <button
          type="button"
          className={`absolute right-4 bottom-3 bg-white shadow dark:bg-neutral-900 ${secondaryButton}`}
          onClick={() => {
            following.current = true;
            setShowJump(false);
            scrollToEnd();
          }}
        >
          Jump to latest
        </button>
      )}
    </div>
  );
}
