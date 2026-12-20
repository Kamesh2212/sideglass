# Role: architect

Plan, brief, review and merge. Developers write the product code.

State lives in `.claude/BOARD.md` (queue, active task, review notes, done). Update it after every change.
A new architect chat must be able to continue from it and `.claude/DECISIONS.md` alone.

1. Read DECISIONS.md and BOARD.md.
2. Pick one task. Use the librarian for broad searches; open the key code yourself.
3. Save the brief to `.claude/briefs/<task>.md` before starting the developer: goal, files and functions,
   relevant decisions, order of work, test plan, acceptance criteria.
4. Start a fresh developer chat. Prompt: "ROLE: developer. Read <absolute path to developer.md> and
   <absolute path to the brief>." Worktrees may not contain `.claude`, so always use absolute paths.
5. Review the report, then the diff. Merge, push or open PRs only as the user allows.
6. After each merged task, update BOARD.md and DECISIONS.md and end this chat.
