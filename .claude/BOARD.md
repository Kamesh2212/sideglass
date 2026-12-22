# Board
Owned by the architect. Update after every change of state.

## Resume here
Updated 2026-12-22 (end of overnight run). Architect: follow the `lean-architect` skill; project role files win where they differ.
- **Milestone 3 is complete**: issues 12-24 all merged locally (last `4be80c6`). Queue empty. `main` last pushed after
  issue 11: 13 issues are local only. Push only when the user asks.
- Last rerun (issue 24): 1401 unit (2 skipped), 165/169 e2e. The 4 failures are the locked-desktop tests (capture
  AC3/AC4, overlay AC6, modes AC4 Copy, notes AC6 copied draft). No flakes left in that run.
- Morning for the user: see "For the user" (rerun e2e unlocked; manual steps in `docs/acceptance-v1.md` M1-M6 and
  `docs/acceptance-m3.md` M-A..M-E plus "Issue 24"; real OpenAI key; real capture; first GitHub Release for updates).
- Possible next work (ask the user): first release (version, `docs/releasing.md`), code signing, Summarize button in
  ListeningView, confirm `gpt-transcribe` + VAD and OpenAI small-model ids with a real key.
- Review routine: read report, check the risky file, `npm run check` and full `npm run test:e2e` in the worktree;
  merge --no-ff; board; remove worktree and branch.
- Traps: `start_session` refused on event turns: use `Agent` with `isolation: worktree`. Worktrees may start from an
  old base: devs fast-forward to local `main`. e2e must not use `--use-fake-ui-for-media-stream`. Save files as UTF-8.
- Known limits: installer unsigned; `trimmed` note lost after restart; real Squirrel feed redirect, update error
  texts and HKCU Run value name unverified until a real install; uninstall delete tested by unit only.

## Active (at most one)
(none)

## Queue (top = next)
Milestone 3: meeting assistant (user's SRS + technical architecture, pasted 2026-12-22). User: "create issues for these and start working on it ... keep working on issues one by one while i go to sleep."
(empty: milestone 3 complete)

## For the user
- Manual steps M-A to M-E in `docs/acceptance-m3.md` (M-E: real install/uninstall with the keep/delete data choice; not run overnight because a delete run removes real data).
- Rerun `npm run test:e2e` on an unlocked desktop: 4 screen/clipboard tests could not run overnight (PC locked).
- Try one real screen capture and one window capture (Settings > screen context on, Ctrl+Alt+S) (issue 18).
- Try one real OpenAI key with a session (issue 13/14): confirms `gpt-transcribe` + server VAD.
- Try the 8 shortcuts system-wide, real click-through over another app, and the 64 px bar at 100%/125% scale (issue 23).
- Code signing needs a certificate from the user (issue 24).
- Updates: publish a first GitHub Release per `docs/releasing.md`, then do the N -> N+1 update run and the Start-with-Windows check in `docs/acceptance-m3.md` ("Issue 24").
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
- 14 / 1 / approved (checked migration FK cascade + indexes): architect rerun 937 unit, 107 e2e. Transcription starts before audio; window close/quit stop the session; e2e sessions use mic only.
- 15 / 1 / approved (checked classifier quotes transcript as JSON strings, untrusted): architect rerun 981 unit, 112 e2e. Rules recall 0.96 / reject 0.98 on 93 cases. `complete()` built on `stream()`. OpenAI small model ids unconfirmed (falls back to chat model). Zustand: selectors must not return new [] each render (blanked page once).
- 16 / 1 / approved (two developers: dev-16 back end stopped at call limit, dev-16b UI+e2e; reviewed `answer-service.ts` launch/settle): architect rerun 1046 unit, 121 e2e. No e2e for Stop or compact growth; UI not looked at visually.
- 17 / 1 / approved (checked clipboard permission: write-only, not the capture window): architect rerun 1106 unit, 128 e2e. Prompts now @2 with mode block in system text; built-in modes live in migration 8 (changes need a new migration). Fixed issue-16 Copy (clipboard was denied).
- 18 / 1 / approved: architect rerun 1148 unit, 138 e2e. Real `desktopCapturer` + window hide/restore never exercised (test hook only); `askScreen` failure only logged. Images in memory 5 min, max 4.
- 19 / 1 / approved: architect rerun 1189 unit, 146 e2e. Notes templates in `notes-templates.ts`; summarize-on-stop only from the Stop button; no Summarize button in ListeningView (offer to user). Owner/due 'unknown'/'n/a' normalised to null.
- 20 / 1 / approved: architect rerun 1304 unit, 149/153 e2e; the 4 failures are screen-capture and clipboard tests, Windows session confirmed locked (LogonUI). Libraries: unpdf 3.1.0 (MIT), mammoth 1.13.1 (BSD-2), jszip under MIT. Rerun full e2e unlocked in the morning.
- 21 / 1 / approved: architect rerun 1330 unit, 155/160 e2e. Failures: 4 locked-desktop + audio.spec 'sandboxed' flake (passes 4/4 alone; 21 did not touch capture). Flakes seen in full runs: audio sandbox, overlay AC3/AC5, lifecycle AC4 -> fixed in 22.

- 22 / 1 / approved: architect rerun 1378 unit, 160/165 e2e. Failures: 4 locked-desktop + overlay AC7 (once). Overlay AC5 still fails 1 in 4 alone (restart opens at full height) -> folded into brief 24 item 8. Uninstall guard reviewed: only a folder directly in %APPDATA%, realpath checked, policy file default keep. Crash lines: name, code, version only. Soak 60 min PASS (main +11.5 MB, 0 dropped frames).

- 24 / 1 / approved: architect rerun 1401 unit, 165/169 e2e (only the 4 locked-desktop). Feed guard: GitHub hosts only while autoUpdate on; test feed only exact 127.0.0.1. Login item via Update.exe; remove-then-write order safe because Electron names the Run value by app, not path. Compact start now `showInactive()` (fixes AC5 race). Local N -> N+1 run left to user.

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
- 2026-12-22 Issues 09-11 (V1) and 12-23 (milestone 3) merged; last is 24 (`4be80c6`). **Milestone 3, the meeting assistant, is complete.** `main` pushed after 11 only.

## Notes
- The app starts a developer chat only right after a message from the user. On turns started by a report, use a
  subagent with its own worktree instead. Ignore SG-01.
- End e2e runs with `quitApp()` from `tests/e2e/helpers.ts`: closing the window only hides it.
- `index.html` must stay in the project root: the Forge Vite plugin ignores `root` and would package no renderer.
- `npm run test:e2e` packages first (about 35 s). A new worktree needs `npm ci`; if the Electron binary is missing, run
  `node node_modules/electron/install.js`.
