# Issue 16 hand-over (developer stopped at the 60-call limit, steps 1-3 done)

Branch `claude/issue-16-fd4671` (worktree `.claude/worktrees/issue-16-fd4671`, `npm ci` already run there).
Commits: 5b324b1 (step 1), a550503 (step 2), 5127a9d (step 3). `npm run check` parts run so far: tsc, eslint, prettier, vitest (68 files, 1038 pass, 2 skipped). e2e NOT run yet.

## What exists
- `src/shared/answers.ts`: kinds/statuses, `AnswerResponse`, request schemas, `ANSWER_KIND_LABELS`.
- IPC (`src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/ipc/answers-handlers.ts`): `answers:start|refine|stop|list`; events `answers:started` (added, brief had only delta/finished: auto answers need it), `answers:delta` {sessionId, responseId, offset, text}, `answers:finished` {response}. Preload: `window.sideglass.answers.{start,refine,stop,list,onStarted,onDelta,onFinished}`.
- Service `src/services/answers/answer-service.ts` (one running answer per session; new one stops old; `onDetected` = auto answer when `autoAnswer && detectionEnabled`; marks event `answered` and emits `detection:event`). Wired in `src/main/index.ts` (abandonAll on history clear and clear-all-data, shutdown on quit). Target = `settings.chatTarget`, else openai + DEFAULT_MODELS.openai.
- Settings: `autoAnswer` (false), `contextSeconds` (60, 30..180) in `src/shared/settings.ts`, both in the renderer patch; `settings-store.updateDetection` type already accepts them. NO UI for them yet.
- Migration 7 `ai_responses` (+ extra encrypted `question` column, deviation); `history-key.ts` clear deletes it; `failInterrupted()` at start-up.
- Refinement thread rule: all refinements set `parent_id` = the response they came from; in the prompt thread a rewrite (shorter/longer/regenerate) replaces its parent, a follow-up adds to it.

## Left to do
Step 4 UI (renderer):
1. `src/renderer/stores/answers-store.ts` (zustand, like `chat-store.ts`/`detection-store.ts`): responses by sessionId; `init()` listens to onStarted/onDelta (apply when `content.length === offset`, else reload via `answers.list`)/onFinished; `load(sessionId)`, `start`, `refine`, `stop`. Call `init()` where `useDetectionStore.getState().init()` is called (App.tsx).
2. Answer card under its question in `src/renderer/components/DetectedEvents.tsx` (`QuestionCards`): today it shows only events with status `new`; it must now show `new` AND `answered` events (dismissed hidden), with "Answer" button when no answer exists (testid e.g. `question-card-answer`), streamed `Markdown` (components/Markdown.tsx), Stop, Copy (navigator.clipboard), Regenerate, Shorter, Longer, follow-up input (threaded under latest complete response), model shown on card, error via `describeError`/`ErrorNoticeView` (`components/chat/error-notice.ts`; `errorText`/`errorAction` in `src/shared/chat.ts`; map `retry` action to regenerate). Needs testids for e2e.
3. Manual "Ask" box in `ListeningView.tsx` (always works while a session exists) -> `answers.start({sessionId, question})`; typed-question answers (eventId null) render as their own cards.
4. Saved session (`SessionView.tsx`): load answers, show them read-only under each event (Copy only), typed ones in their own list.
5. Compact mode: grow the bar when an answer starts (look at `src/renderer/lib/use-compact-behaviour.ts`, `window.sideglass.window.setExpanded(true)`, issue 23 behaviour used by chat).
6. Settings UI: "Suggested answers" in `DetectionSettings.tsx` (or a new section): auto-answer switch (disabled unless detection on) and context seconds control; testids `auto-answer`, `context-seconds`.
7. Unit tests for the store (pattern: `tests/unit/detection-store.test.ts`, `chat-store.test.ts`) and any pure UI helpers.

Step 5 e2e + marker test: `tests/e2e/answers.spec.ts` modelled on `tests/e2e/detection.spec.ts` (fake realtime server `tests/support/fake-realtime-server.ts`; its `modelReply(body)` is one text for every `/openai/v1/responses` request, so branch on `body.instructions` containing 'label one line' (classifier) vs the answer system text). It cannot make a model request fail: add an option such as `modelStatus?: (body) => number | null` to answer with an HTTP error (AC6), and ideally split the reply into several deltas. chatTarget is main-only: set it in e2e by a `window.sideglass.chat.send({conversationId:null, provider:'openai', model:'gpt-5.4-mini', text:'hi'})` first (fake server answers it), otherwise answers use openai + default model id.
AC list: auto on -> card streams answer; auto off -> Answer button + manual Ask; shorter/longer/regenerate/follow-up create linked answers with right kind (check via `answers.list`); failing AI call shows error and listening continues; answers encrypted in the db file (`raw.includes(Buffer.from(ANSWER))` false), reopen with session (read-only, Copy only), removed with the session and by `history.clear`/clear data (`counts()` of `ai_responses`); marker test: log has no question/transcript/answer text (see the end of detection.spec AC5+AC7 test). Then run FULL `npm run test:e2e` (does package + check:fuses; slow: run in background) and `npm run check`.

## Reviewer attention
- `answer-service.ts` `settle`/`launch` ordering (old answer settled only after the prompt built OK), `threadFor` rule.
- A new answer stops the running one in the same session, so with auto-answer two quick detected questions cut the first answer (per brief).
- `autoAnswer` stored value stays when detection is switched off but is ineffective (service checks both).
