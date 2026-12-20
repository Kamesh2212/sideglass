# Sideglass

A floating Windows 10/11 desktop assistant for GPT and Claude, with optional screen-capture exclusion. Local-first:
no backend, the main process talks to the AI providers directly. "Sideglass" is a working name.

Stack: Electron, React, TypeScript, Tailwind, Electron Forge with Vite. Design: `docs/ARCHITECTURE.md`.

Status: scaffold only (secure window, `app://` protocol, typed IPC). No AI features yet.

## Requirements

- Windows 10 or 11
- Node.js 24 and npm 11

## Commands

| Command            | What it does                                                   |
| ------------------ | -------------------------------------------------------------- |
| `npm install`      | Install dependencies (lets the Electron binary download)       |
| `npm start`        | Run the app with the Vite dev server                           |
| `npm run check`    | Types, lint (with import boundaries), format check, unit tests |
| `npm run test`     | Unit tests only (Vitest)                                       |
| `npm run test:e2e` | Package, then run Playwright against the built app             |
| `npm run package`  | Build `out/Sideglass-win32-x64/Sideglass.exe`                  |
| `npm run format`   | Format with Prettier                                           |

Tests set `SIDEGLASS_USER_DATA` to a temporary folder so they never touch real data.
