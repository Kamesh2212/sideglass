# Board
Owned by the architect. Update after every change of state.

## Active (at most one)
- 04 / subagent of the architect chat, own worktree / Standard (Sonnet) / round 0

## Queue (top = next)
05 Credential store and key settings
06 Provider layer: OpenAI and Anthropic
07 Encrypted conversation storage
08 Chat engine and chat interface (then milestone 2)
09 Conversation management, export, clear data
10 Diagnostics, hardening, V1 acceptance run
11 Installer, icon, start with Windows

## For the user
- Review the "Model" decisions in DECISIONS.md.
- Trust this repository in Claude Desktop (button in the SG-01 session). Until then developers run as subagents of the
  architect chat. Do not let the old SG-01 session build: issue 01 is being done here.
- Try by hand: press `Ctrl+Space` in and out of the window, the tray icon, and recording `Alt+Space` as the shortcut.
  Tests do not press system-wide keys or click the tray.
- Real API keys and real meeting apps are needed for the final checks in issues 04 and 10.

## Review log
(issue / round / verdict / why)
- 01 / 1 / approved: diff matches the brief; architect rerun: 35 unit and 9 e2e tests pass.
- 02 / 1 / approved: architect rerun: 71 unit and 10 e2e tests pass. The start-up error dialog has no automated test: check
  it in issue 10.
- 03 / 1 / approved: architect rerun: 115 unit and 26 e2e tests pass. Three small fixes go into brief 04 (dark
  background, shortcut error wording, retry of an unregistered shortcut).

## Done
- 2026-12-20 Project setup, detailed architecture, issues. Risky Electron features tested in a throwaway app.
- 2026-12-20 Issue 01 merged.
- 2026-12-20 Issue 02 merged.
- 2026-12-20 Issue 03 merged.

## Notes
- End e2e runs with `quitApp()` from `tests/e2e/helpers.ts`: closing the window only hides it.
- `index.html` must stay in the project root: the Forge Vite plugin ignores `root` and would package no renderer.
- `npm run test:e2e` packages first (about 35 s). A new worktree needs `npm ci`; if the Electron binary is missing, run
  `node node_modules/electron/install.js`.
