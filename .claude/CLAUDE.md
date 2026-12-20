# Sideglass: notes for Claude

Floating Windows 10/11 desktop assistant for GPT and Claude, with optional screen-capture exclusion.
Electron, React, TypeScript, Tailwind, Zustand, SQLite. Local-first, no backend. "Sideglass" is a working name.

Read `.claude/DECISIONS.md` first. Search memory only if it does not answer the question. Broad searches go to
the `librarian` agent. Full plan: `docs/architecture-plan.md` (open only the section you need).

## Map (planned; no code exists yet)
- Main process (window, shortcuts, capture protection, IPC): `src/main/`, entry `index.ts`
- Preload bridge: `src/preload/index.ts`
- React interface: `src/renderer/`
- AI providers and storage (run in the main process): `src/services/ai/`, `src/services/storage/`
- Shared types: `src/shared/`

## Checks
- None yet. Add the test, lint and build commands when the app is scaffolded.

## Memory
MemPalace wing: `sideglass`. Save one short drawer per lasting decision.

## Roles
A first message saying "ROLE: architect" or "you are the architect" (same for developer): read
`.claude/roles/<role>.md` in this project first.
