# Sideglass: notes for Claude

Floating Windows 10/11 desktop assistant for GPT and Claude, with optional screen-capture exclusion.
Electron, React, TypeScript, Tailwind, Zustand, SQLite. Local-first, no backend. "Sideglass" is a working name.

Read `.claude/DECISIONS.md` first (from a worktree, use the live copy in
`C:\Users\USER\Desktop\claude\sideglass\.claude\`). Search memory only if it does not answer the question. Broad searches go to
the `librarian` agent. Design: `docs/ARCHITECTURE.md` (open only the sections you need). Product plan:
`docs/architecture-plan.md`. Issues: `.claude/issues/`. Commit locally only; never push.

## Map (planned; no code exists yet)
- Main process (window, shortcuts, capture protection, IPC): `src/main/`, entry `index.ts`
- Preload bridge: `src/preload/index.ts`
- React interface: `src/renderer/`
- AI providers and storage (run in the main process): `src/services/ai/`, `src/services/storage/`
- Shared types: `src/shared/`

## Checks
- From issue 01: `npm run check` (types, lint, format, unit tests), `npm run test:e2e`, `npm run package`

## Memory
MemPalace wing: `sideglass`. Save one short drawer per lasting decision.

## Roles
A first message saying "ROLE: architect" or "you are the architect" (same for developer): read
`.claude/roles/<role>.md` in this project first.
