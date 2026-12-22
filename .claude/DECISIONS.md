# Decisions
Current ones only, under 100 lines. Delete replaced entries; history lives in MemPalace.
Format: `YYYY-MM-DD - decision - why`

## User
From the rough plan (`docs/architecture-plan.md`) unless noted.
- 2026-12-20 - Windows 10/11 only, with GPT and Claude as the V1 providers - keeps the first release small
- 2026-12-20 - Local-first, no backend; the main process calls the AI APIs directly - less infrastructure and cost
- 2026-12-20 - Build the desktop shell before any AI work - window and capture behaviour is the main early risk
- 2026-12-20 - First milestone: an executable with a floating, draggable, always-on-top React window, `Ctrl+Space`
  and a verifiable capture-protection setting - proves the foundation
- 2026-12-20 - Capture exclusion is a setting with a visible status, never presented as a guarantee - capture apps
  behave differently
- 2026-12-20 - Stack: Electron, React, TypeScript, Tailwind, Zustand, SQLite, Electron Forge, Vitest, Playwright -
  from the plan
- 2026-12-20 - Use Electron `setContentProtection`, no custom C++ module for now - Electron already exposes it
- 2026-12-20 - Context isolation, sandboxed renderer, validated IPC; API keys never reach the renderer, the
  database or logs - security
- 2026-12-20 - One `AIProvider` interface per provider, streaming - the chat engine stays provider-neutral
- 2026-12-22 - Public GitHub repo Kamesh2212/sideglass, `main` pushed on the user's request; push only when the user asks - user instruction in chat
- 2026-12-20 - The architect creates issues, gives each to a new developer chat and runs them while the user is away,
  as in focustrack and RecallRealm - user instruction in chat

## Model
Made by Claude while the user was away; the user can overrule any of them. Details: `docs/ARCHITECTURE.md`.
- 2026-12-20 - Folder and working name `sideglass` - user let Claude choose
- 2026-12-20 - `node:sqlite`, not better-sqlite3 - built into Electron, no native rebuild; tested in Electron 45
- 2026-12-20 - API keys through async `safeStorage` (DPAPI), not Credential Manager - same per-user protection, no
  native module; the synchronous API is removed in Electron 46
- 2026-12-20 - Conversation titles and content encrypted with AES-256-GCM - the plan asks for protection at rest;
  cost: no SQL search over content
- 2026-12-20 - TypeScript 6.0.x, not 7 - typescript-eslint does not support 7 yet
- 2026-12-20 - Storage foundation comes before the window - window, shortcut and capture settings must be saved
- 2026-12-20 - `Control+Space` is the default but can be changed - the plan names it; it may clash with editors
- 2026-12-20 - Capture protection is off by default - it is an option the user turns on
- 2026-12-20 - Normal taskbar button, name and process - capture exclusion is the only visibility feature
- 2026-12-20 - Click-through, images, voice, themes and automatic updates come after V1 - scope
- 2026-12-20 - Default models `claude-opus-5-5` and `gpt-6.2-sol` (the official docs call Sol the everyday model); the
  user can pick any listed model - checked against the docs that day
- 2026-12-20 - A refusal is shown as it is, with no automatic switch to another Claude model (Anthropic offers one) - the
  reply should come from the model the user chose
- 2026-12-20 - The AI SDKs must ignore `OPENAI_*` and `ANTHROPIC_*` environment variables - they could redirect a key
- 2026-12-20 - At most about 150,000 tokens of a conversation are sent per message; older ones are left out and the app
  says so - limits the cost of one message
- 2026-12-20 - Chat split into engine (08) and interface (08b) - each stays small enough to review
- 2026-12-22 - Export and clear-all-data run in main; export content never passes through the renderer; clear-all keeps the database file and the app running - simpler and safer
- 2026-12-22 - Own logger `src/main/log.ts` with a field allow-list; never error messages or stacks - SDK errors can echo request content
- 2026-12-22 - Milestone 3 builds the user's meeting-assistant SRS as issues 12-22, keeping its guardrails: capture only on user action, visible listening state, no proctoring bypass - user instruction in chat
- 2026-12-22 - Audio through Electron's built-in capture (getUserMedia, getDisplayMedia loopback) in a hidden sandboxed window, no native helper - no .NET/C++ toolchain here; fewer moving parts
- 2026-12-22 - OpenAI realtime transcription behind a provider-neutral adapter - user already has an OpenAI key; adapter allows replacement
- 2026-12-22 - Vision models instead of a separate OCR engine; in-memory keyword search over decrypted data instead of SQLite FTS - keeps content encrypted at rest
- 2026-12-22 - Screenshots and uploads held in memory only (5 min, max 4), never on disk or in the database; history stores "[image attached]" - privacy
- 2026-12-22 - Automatic updates: Squirrel feed on GitHub Releases (`UPDATE_FEED_URL` in `src/main/update-guard.ts`), off by default, never restarts on its own; Start with Windows goes through `Update.exe --processStart` - updates
- 2026-12-22 - Uninstall keeps data unless the user chose delete in Settings > Data; delete only the folder directly in %APPDATA% - data
