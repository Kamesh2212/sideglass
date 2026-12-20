# Board
Owned by the architect. Update after every change of state.

## Active (at most one)
- 01 / subagent of the architect chat, own worktree / Standard (Sonnet) / round 0

## Queue (top = next)
02 Database foundation and settings store
03 Floating window, tray and global shortcut
04 Capture protection, status and self-test (then milestone 1)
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
- Real API keys and real meeting apps are needed for the final checks in issues 04 and 10.

## Review log
(issue / round / verdict / why)

## Done
- 2026-12-20 Project setup, detailed architecture, issues. Risky Electron features tested in a throwaway app.
