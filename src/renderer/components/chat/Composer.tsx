import { useState, type KeyboardEvent } from 'react';
import { useChatStore } from '../../stores/chat-store';
import { ModelSelect } from './ModelSelect';
import { focusRing, secondaryButton } from './styles';

export function Composer({ locked }: { locked: boolean }) {
  const [draft, setDraft] = useState('');
  const running = useChatStore((s) => s.runningId !== null);
  const send = useChatStore((s) => s.send);
  const stop = useChatStore((s) => s.stop);
  const newChat = useChatStore((s) => s.newChat);
  const canSend = !locked && !running && draft.trim().length > 0;

  const submit = async () => {
    if (!canSend) return;
    // The text stays in the box when the send fails, so nothing typed is lost.
    if (await send(draft)) setDraft('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void submit();
  };

  return (
    <div className="space-y-2 border-t border-neutral-200 p-3 dark:border-neutral-700">
      <textarea
        id="main-control"
        data-testid="composer"
        aria-label="Message"
        rows={2}
        value={draft}
        disabled={locked}
        placeholder={locked ? 'Saved conversations are locked.' : 'Message (Enter to send, Shift+Enter for a new line)'}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        className={`field-sizing-content max-h-40 min-h-12 w-full resize-none rounded border border-neutral-400 bg-white px-2 py-1.5 text-sm disabled:opacity-60 dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`}
      />
      <div className="flex items-center gap-2">
        <ModelSelect />
        <button type="button" data-testid="new-chat" className={`ml-auto ${secondaryButton}`} onClick={newChat}>
          New chat
        </button>
        {running ? (
          <button
            type="button"
            data-testid="stop"
            className={`rounded bg-red-800 px-3 py-1.5 text-sm text-white hover:bg-red-900 ${focusRing}`}
            onClick={() => void stop()}
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            data-testid="send"
            disabled={!canSend}
            className={`rounded bg-blue-800 px-3 py-1.5 text-sm text-white hover:bg-blue-900 disabled:opacity-60 ${focusRing}`}
            onClick={() => void submit()}
          >
            Send
          </button>
        )}
      </div>
    </div>
  );
}
