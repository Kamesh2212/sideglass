# Board
Owned by the architect. Update after every change of state.

## Resume here
Updated 2026-12-21. Architect: follow the `lean-architect` skill; project role files win where they differ.
- Last merged: issue 13 (transcription: OpenAI realtime `gpt-transcribe`, 16->24 kHz upsample, reconnect, `ws` 8.23.4). 884 unit (2 skipped), 96 e2e. Before it: 23, 12.
- Next: milestone 3, issues 12-22 in order. Overnight: on report-started turns use `Agent` with `isolation: worktree` (start_session refused there). Merge locally after review; do not push.
- Known: login item uses the versioned `app-x.y.z` exe path (breaks on update; fix with auto-update). Installer unsigned (SmartScreen warns).
- Known: `trimmed` note lost after restart (in acceptance doc). Flake seen once: `shortcut.spec` AC5 notice test.
- Open for the user: "Model" lines in DECISIONS.md; manual checks under "For the user"; real keys only in issue 10.
- Traps: `start_session` works only on a turn started by the user's own message; on report-started turns use an `Agent`
  subagent with `isolation: worktree`. Save files as UTF-8 (one U+FFFD slipped in during 06). `cd` into a worktree moves
  the shell: use `git -C` or a subshell.

## Active (at most one)
- 14: session local_7727fd08-2bfe-47b5-b8e3-18ae5bff338b (dev-14), Sonnet high (state machine, migration, broad UI). Brief `.claude/briefs/14.md`.

## Queue (top = next)
Milestone 3: meeting assistant (user's SRS + technical architecture, pasted 2026-12-22). User: "create issues for these and start working on it ... keep working on issues one by one while i go to sleep."
15 Question detection
16 Context manager, prompt engine and live answers
17 Modes and structured technical answers
18 Screen context: user-approved screenshots
19 Meeting summaries and follow-ups
20 Knowledge base
21 Search, themes and diagnostics
22 Metrics, hardening and milestone 3 acceptance
24 Automatic updates

## For the user
- Try one real OpenAI key with a session (issue 13/14): confirms `gpt-transcribe` + server VAD.
- Try the 8 shortcuts system-wide, real click-through over another app, and the 64 px bar at 100%/125% scale (issue 23).
- Code signing needs a certificate from the user (issue 24).
- Manual steps M1-M6 in `docs/acceptance-v1.md` (real keys, capture apps, shortcut, tray, shutdown).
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
- 08 / 1 / approved (full review of `index.ts` wiring): architect rerun: 570 unit and 53 e2e tests pass. `shutdown()` is sync
  on `before-quit`; the database closes in `will-quit`. `history.clear` calls `chat.abandonAll()` first. The "third message"
  test flake did not reproduce.
- 08b / 1 / approved (full review of `Markdown.tsx`, `app:openExternal`, `chat-store` event holding): architect rerun: 699
  unit and 59 e2e tests pass. Links are buttons calling the bridge; main re-validates `https:`. Accepted deviation: keyboard
  retry tested on 429/stopped since 401 maps to Settings.
- 09 / 1 / approved (reviewed `index.ts` clear-data wiring): architect rerun: 723 unit and 67 e2e pass. Delete is refused while locked.
- 10 / 1 / approved (full review of `log.ts`): architect rerun: 728 unit and 71 e2e pass (one flake on first run), fuse check ok.
- 11 / 1 / approved (reviewed Squirrel gate in `index.ts`): architect rerun: 736 unit and 75 e2e pass.
- 12 / 1 / approved (full review of `capture-permissions.ts`, `security.ts`): architect rerun 790 unit, 82 e2e. Notes for 13/14: loopback start can delay mic frames ~1 s (burst, no loss); e2e must never use `--use-fake-ui-for-media-stream` (bypasses permission handlers); permission-denied path only unit-tested.
- 23 / 1 / approved (checked `test-hooks.ts` gate: unpackaged + SIDEGLASS_TEST_HOOKS=1 only): architect rerun 816 unit, 90 e2e. Shortcut IPC now a record of 8 named shortcuts.
- 13 / 1 / approved (checked `realtime-guard.ts`: exact URL, local test only unpackaged): architect rerun 884 unit, 96 e2e. Unverified vs real service: `server_vad` with `gpt-transcribe`, error code names (one constant `TURN_DETECTION` to change).

## Done
- 2026-12-20 Project setup, detailed architecture, issues. Risky Electron features tested in a throwaway app.
- 2026-12-20 Issue 01 merged.
- 2026-12-20 Issue 02 merged.
- 2026-12-20 Issue 03 merged.
- 2026-12-20 Issue 04 merged. **Milestone 1, the desktop shell, is complete** except for manual tests with real apps.
- 2026-12-20 Issue 05 merged.
- 2026-12-20 Issue 06 merged.
- 2026-12-20 Issue 07 merged.
- 2026-12-21 Issue 08 merged.
- 2026-12-21 Issue 08b merged. **Milestone 2, chat, is complete.**

## Notes
- The app starts a developer chat only right after a message from the user. On turns started by a report, use a
  subagent with its own worktree instead. Ignore SG-01.
- End e2e runs with `quitApp()` from `tests/e2e/helpers.ts`: closing the window only hides it.
- `index.html` must stay in the project root: the Forge Vite plugin ignores `root` and would package no renderer.
- `npm run test:e2e` packages first (about 35 s). A new worktree needs `npm ci`; if the Electron binary is missing, run
  `node node_modules/electron/install.js`.
