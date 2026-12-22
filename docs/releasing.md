# Releasing Sideglass

Installed copies update themselves from the GitHub Releases of `Kamesh2212/sideglass` through Squirrel (Electron's
`autoUpdater`), but only when the user turned on Settings > Updates > "Update automatically". The feed address is one
constant, `UPDATE_FEED_URL` in `src/main/update-guard.ts`:
`https://github.com/Kamesh2212/sideglass/releases/latest/download`.

## Steps (all done by you; nothing here is automatic)
1. Bump `version` in `package.json` (and `package-lock.json`). Squirrel compares versions: each release must be higher.
2. `npm run check`, then `npm run test:e2e`.
3. `npm run make`. Output: `out/make/squirrel.windows/x64/` with
   - `RELEASES` (text file: SHA1, package name, size of the newest full package),
   - `sideglass-<version>-full.nupkg`,
   - `SideglassSetup.exe` (first-time installer).
   `make` starts from an empty output folder, so no `-delta.nupkg` is produced. Delta packages need the previous
   `RELEASES` and full package in the output folder first; we do not use them (installed copies download the full
   package, about 150 MB).
4. On GitHub create a new Release with a tag such as `v<version>` and upload **`RELEASES`**, **`sideglass-<version>-full.nupkg`**
   and **`SideglassSetup.exe`** as release assets. File names must stay exactly as made: the feed finds the package by
   the name inside `RELEASES`. Publish it (a draft or pre-release is not served by `releases/latest`).
5. Check `https://github.com/Kamesh2212/sideglass/releases/latest/download/RELEASES` in a browser: it must redirect to
   the file (today, before any release exists, it answers 404, which the app shows as `update_no_release`).

## What the app does
- Off by default. When on: first check 30 s after start, then every 6 hours, plus the manual "Check for updates" button.
  Squirrel downloads in the background and verifies the package against the hash in `RELEASES`. A check that was
  interrupted is simply repeated at the next check. The app shows "Update ready - restart to apply" with "Restart now"
  and "Later" and never restarts by itself; "Restart now" is disabled while it is listening.
- User data (`%APPDATA%\Sideglass`) is not part of the install folder (`%LOCALAPPDATA%\sideglass`) and is never touched.
- Errors show a code only: `update_offline`, `update_failed`, `update_no_release`.
- Start with Windows points at `%LOCALAPPDATA%\sideglass\Update.exe --processStart Sideglass.exe --process-start-args --hidden`,
  which survives updates; an entry from an older install is replaced at the next start.
- Network: the update feed host (github.com and GitHub's release file hosts) is allowed only while updates are on.
- Electron notes: Squirrel holds a file lock for a few seconds after the first run (`--squirrel-firstrun`); the 30 s
  delay before the first check covers it.

## Unsigned builds and code signing
The installer and the app are **not code signed**. Windows SmartScreen shows "Windows protected your PC / unknown
publisher" on first run (More info > Run anyway). Removing the warning needs a code-signing certificate that you buy
and hold; with one, set it in `forge.config.ts` (`MakerSquirrel` `certificateFile` and `certificatePassword`, taken from
environment variables, never committed). Do this yourself; it is outside the build.

## Testing an update without publishing
Install version N with its `SideglassSetup.exe`, serve version N+1's three files from a local folder
(for example `npx http-server -p 5123`), and start the installed app with
`SIDEGLASS_UPDATE_FEED_TEST=http://127.0.0.1:5123/` set. That variable is honoured only for exactly
`http://127.0.0.1:<port>/`. Turn on Updates, press "Check for updates", then "Restart now". See `docs/acceptance-m3.md`
(Issue 24) for the checklist.
