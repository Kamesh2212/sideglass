import { useState, type FormEvent } from 'react';
import { ANSWER_KIND_LABELS, MAX_FOLLOW_UP_LENGTH, type AnswerResponse } from '../../shared/answers';
import { PROVIDER_NAMES } from '../../shared/providers';
import { actionsFor, copyableText, useAnswersStore } from '../stores/answers-store';
import { modeNameOf, useModesStore } from '../stores/modes-store';
import { useViewStore } from '../stores/view-store';
import { Markdown } from './Markdown';
import { UsedDocuments } from './UsedDocuments';
import { ErrorNoticeView } from './chat/ErrorNoticeView';
import { describeError, type ActionKind } from './chat/error-notice';
import { focusRing, secondaryButton } from './chat/styles';

const small = `${secondaryButton} !px-2 !py-1 !text-xs`;

function ModelLabel({ r }: { r: AnswerResponse }) {
  const mode = useModesStore((s) => modeNameOf(s.modes, r.modeId));
  if (!r.provider || !r.model) return null;
  return (
    <span className="flex min-w-0 flex-wrap justify-end gap-x-2 text-xs text-neutral-600 dark:text-neutral-400">
      {mode && (
        <span data-testid="answer-mode" className="truncate">
          {mode}
        </span>
      )}
      <span data-testid="answer-model">
        {PROVIDER_NAMES[r.provider]} · {r.model}
      </span>
    </span>
  );
}

function CopyButton({ r }: { r: AnswerResponse }) {
  const [copied, setCopied] = useState(false);
  const text = copyableText(r);
  if (text === null) return null;
  return (
    <button
      type="button"
      data-testid="answer-copy"
      className={small}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function FollowUp({ r }: { r: AnswerResponse }) {
  const [text, setText] = useState('');
  const refine = useAnswersStore((s) => s.refine);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const typed = text.trim();
    if (typed === '') return;
    void refine(r.id, 'followup', typed).then((ok) => ok && setText(''));
  };
  return (
    <form onSubmit={submit} className="mt-1.5 flex gap-1.5">
      <input
        type="text"
        data-testid="answer-followup-input"
        aria-label="Follow-up question"
        placeholder="Ask a follow-up…"
        maxLength={MAX_FOLLOW_UP_LENGTH}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className={`min-w-0 flex-1 rounded border border-neutral-400 bg-white px-2 py-1 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`}
      />
      <button type="submit" data-testid="answer-followup-send" className={small} disabled={text.trim() === ''}>
        Send
      </button>
    </form>
  );
}

/**
 * One answer and what was refined from it, oldest first. The newest one carries the buttons; a saved session
 * (`readOnly`) shows Copy only.
 */
export function AnswerThread({ thread, readOnly = false }: { thread: readonly AnswerResponse[]; readOnly?: boolean }) {
  const stop = useAnswersStore((s) => s.stop);
  const refine = useAnswersStore((s) => s.refine);
  const show = useViewStore((s) => s.show);
  if (thread.length === 0) return null;
  const last = thread[thread.length - 1]!;
  return (
    <div data-testid="answer-thread" className="mt-2 space-y-2">
      {thread.map((r) => {
        const isLast = r === last;
        const actions = actionsFor(r, readOnly);
        const notice = r.status === 'failed' && r.errorCode ? describeError(r.errorCode, r.provider) : null;
        return (
          <section
            key={r.id}
            data-testid="answer-item"
            data-item-id={r.id}
            data-kind={r.kind}
            data-status={r.status}
            aria-label={ANSWER_KIND_LABELS[r.kind]}
            className="rounded border border-neutral-300 bg-white p-2 dark:border-neutral-600 dark:bg-neutral-900"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 data-testid="answer-kind" className="text-xs font-semibold">
                {ANSWER_KIND_LABELS[r.kind]}
              </h3>
              <ModelLabel r={r} />
            </div>
            {r.kind === 'followup' && r.question && (
              <p data-testid="answer-followup-text" className="mt-1 text-xs break-words italic">
                {r.question}
              </p>
            )}
            {r.unreadable ? (
              <p data-testid="answer-unreadable" className="mt-1 text-sm">
                [This answer could not be read.]
              </p>
            ) : (
              <div data-testid="answer-text" aria-live="off" className="mt-1 text-sm break-words">
                {r.content ? (
                  <Markdown text={r.content} />
                ) : (
                  r.status === 'streaming' && <p className="text-neutral-600 dark:text-neutral-400">Thinking…</p>
                )}
              </div>
            )}
            <UsedDocuments refs={r.knowledgeRefs} testId="answer-used" />
            {r.status === 'stopped' && (
              <p data-testid="answer-stopped" className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                Stopped.
              </p>
            )}
            {notice && (
              <ErrorNoticeView
                notice={notice}
                testId="answer-error"
                onAction={(kind: ActionKind) => {
                  if (kind === 'retry') void refine(r.id, 'regenerate');
                  else if (kind === 'settings') show('settings');
                  else show('home');
                }}
              />
            )}
            {(isLast || readOnly) && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {actions.stop && (
                  <button
                    type="button"
                    data-testid="answer-stop"
                    className={small}
                    onClick={() => void stop(r.sessionId)}
                  >
                    Stop
                  </button>
                )}
                {actions.copy && <CopyButton r={r} />}
                {isLast && actions.regenerate && (
                  <button
                    type="button"
                    data-testid="answer-regenerate"
                    className={small}
                    onClick={() => void refine(r.id, 'regenerate')}
                  >
                    Regenerate
                  </button>
                )}
                {isLast && actions.rewrite && (
                  <>
                    <button
                      type="button"
                      data-testid="answer-shorter"
                      className={small}
                      onClick={() => void refine(r.id, 'shorter')}
                    >
                      Shorter
                    </button>
                    <button
                      type="button"
                      data-testid="answer-longer"
                      className={small}
                      onClick={() => void refine(r.id, 'longer')}
                    >
                      Longer
                    </button>
                  </>
                )}
              </div>
            )}
            {isLast && actions.followUp && <FollowUp r={r} />}
          </section>
        );
      })}
    </div>
  );
}
