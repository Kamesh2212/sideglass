# Decisions
Current ones only, under 100 lines. Delete replaced entries; history lives in MemPalace.
Format: `YYYY-MM-DD - decision - why`
Source of all entries below: the user's rough plan, `docs/architecture-plan.md`.

## User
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

## Model
- 2026-12-20 - Folder named `sideglass` - user let Claude choose; working name, to confirm

## To confirm
- Build order: the plan puts capture protection in phase 3 but also in the first milestone. BOARD follows the
  milestone.
- History: phase 2 lists conversation history, but SQLite is in phase 4.
- Key storage: Windows Credential Manager or Electron `safeStorage`. The plan allows an equivalent store.
- Database at rest: the plan asks for protection but names no method.
- `Ctrl+Space` may clash with editor autocomplete and input-language switching. Default or only an option?
