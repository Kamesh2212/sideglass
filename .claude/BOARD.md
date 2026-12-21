# Board
Owned by the architect. Update after every change of state.

## Resume here
Updated 2026-12-21. Architect: follow the `lean-architect` skill; project role files win where they differ.
- **Paused by the user.** Start nothing until the user says to continue.
- Last merged: issue 07 (encrypted conversation storage). `main` is clean; 481 unit and 46 e2e tests pass.
- Active: issue 08, chat engine (`.claude/briefs/08.md`), stopped part-way by the pause. Branch
  `worktree-agent-a79fbac30f7a71ef1` in `.claude/worktrees/agent-a79fbac30f7a71ef1`: two commits (migration 4, context
  builder, `errorAction`, chat service) plus uncommitted, unreviewed work (`src/main/services.ts`,
  `src/main/ipc/chat-handlers.ts`, edits to `index.ts`, `preload`, `shared/ipc.ts`, `handler-stubs.ts`). Its last note: a
  chat-service test sent a third message while the second was still running; the fix belongs in the test.
- To resume 08: start a developer session (Sonnet, medium) with `cwd` set to that worktree and `use_worktree` false. Tell it
  to check the uncommitted files against the brief, finish steps 5 and 6, and run all checks. Review fully: chat code is
  risky.
- Next: 08b chat interface (`.claude/issues/08b.md`; no brief yet), then 09, 10, 11. Write brief 08b from the 08 report
  (bridge functions, `chat:event` shapes, `errorAction`).
- Open for the user: "Model" lines in DECISIONS.md; manual checks under "For the user"; real keys only in issue 10.
- Traps: `start_session` works only on a turn started by the user's own message; on report-started turns use an `Agent`
  subagent with `isolation: worktree`. Save files as UTF-8 (one U+FFFD slipped in during 06). `cd` into a worktree moves
  the shell: use `git -C` or a subshell.

## Active (at most one)
- 08 / subagent of the architect chat, own worktree / Hard (Sonnet) / round 0
  **PAUSED by the user on 2026-12-20.** Do not resume until the user says so. Developer stopped part-way; its work is in
  `.claude/worktrees/agent-a79fbac30f7a71ef1` (branch `worktree-agent-a79fbac30f7a71ef1`), possibly with uncommitted files.

## Queue (top = next)
08b Chat interface (then milestone 2)
09 Conversation management, export, clear data
10 Diagnostics, hardening, V1 acceptance run
11 Installer, icon, start with Windows

## For the user
- Review the "Model" decisions in DECISIONS.md.
- Try by hand: press `Ctrl+Space` in and out of the window, the tray icon, and recording `Alt+Space` as the shortcut.
  Tests do not press system-wide keys or click the tray.
- Fill in `docs/capture-testing.md` with your meeting and recording apps.
- Real API keys are needed for the final checks in issue 10. Enter them yourself in Settings, never in a chat.

## Review log
(issue / round / verdict / why)
- 01 / 1 / approved: diff matches the brief; architect rerun: 35 unit and 9 e2e tests pass.
- 02 / 1 / approved: architect rerun: 71 unit and 10 e2e tests pass. The start-up error dialog has no automated test: check
  it in issue 10.
- 03 / 1 / approved: architect rerun: 115 unit and 26 e2e tests pass. Three small fixes go into brief 04 (dark
  background, shortcut error wording, retry of an unregistered shortcut).
- 04 / 1 / approved: architect rerun: 141 unit and 30 e2e tests pass, including the real self-test (visible when off,
  hidden when on). One small title bar fix goes into brief 05.
- 05 / 1 / approved: architect rerun: 179 unit and 38 e2e tests pass. For issue 07: `getSecret` throws `missing_key` for a
  secret that cannot be decrypted, so use `inspect` first and never overwrite an unreadable data key.
- 06 / 1 / approved: architect rerun: 417 unit and 43 e2e tests pass; no known vulnerabilities reported by the developer's
  audit. I fixed one broken character in the "Checking the key" label. Real providers are still untested (issue 10).
- 07 / 1 / approved: architect rerun: 481 unit and 46 e2e tests pass. Known and accepted: if only the stored check value is
  damaged, readable history is reported as `key_wrong`. Look at it again in issue 10.

## Done
- 2026-12-20 Project setup, detailed architecture, issues. Risky Electron features tested in a throwaway app.
- 2026-12-20 Issue 01 merged.
- 2026-12-20 Issue 02 merged.
- 2026-12-20 Issue 03 merged.
- 2026-12-20 Issue 04 merged. **Milestone 1, the desktop shell, is complete** except for manual tests with real apps.
- 2026-12-20 Issue 05 merged.
- 2026-12-20 Issue 06 merged.
- 2026-12-20 Issue 07 merged.

## Notes
- The app starts a developer chat only right after a message from the user. On turns started by a report, use a
  subagent with its own worktree instead. Ignore SG-01.
- End e2e runs with `quitApp()` from `tests/e2e/helpers.ts`: closing the window only hides it.
- `index.html` must stay in the project root: the Forge Vite plugin ignores `root` and would package no renderer.
- `npm run test:e2e` packages first (about 35 s). A new worktree needs `npm ci`; if the Electron binary is missing, run
  `node node_modules/electron/install.js`.
