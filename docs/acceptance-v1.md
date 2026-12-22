# V1 acceptance record

Checked on 2026-12-22 on Windows 11 (build 26300), branch `claude/issue-10-c64234`.
Automated: `npm run check` (38 files, 728 unit tests pass, 2 skipped) and `npm run test:e2e` (71 pass, includes
`npm run package` and `npm run check:fuses`). Nothing here used a real API key or a real provider.

"Needs user" = cannot be proven without a real key or a meeting app; the manual steps are listed below the table.

| # | Criterion (plan section 10) | How checked | Result | Date |
|---|---|---|---|---|
| 1 | Launch: opens without errors | e2e `launch.spec` "no console errors on a normal launch", "page loads from app://" | pass | 2026-12-22 |
| 2 | Floating window above ordinary windows | e2e `window.spec` "frameless, resizable, ... always on top", "always on top follows the setting" | pass (flag); looking at it over other apps: needs user (M3) | 2026-12-22 |
| 3 | Keyboard shortcut opens and hides | e2e `shortcut.spec` "default shortcut is registered", "change the shortcut"; unit `shortcut-manager`; toggle logic unit `window-bounds` | pass (registration); system-wide press in other apps: needs user (M3) | 2026-12-22 |
| 4 | GPT and Claude both generate responses | e2e `chat.spec` for both dialects against the local fake server; unit `ai-providers` | pass against fake servers; real replies: needs user (M1) | 2026-12-22 |
| 5 | Streaming shows incremental output | e2e `chat.spec` "deltas arrive before the reply ends, then one finished" (both dialects); `chat-ui.spec` | pass | 2026-12-22 |
| 6 | Conversation history survives restart | e2e `conversations.spec` (list, open, rename, delete after `restart()`); `history.spec` | pass | 2026-12-22 |
| 7 | Capture protection reports the actual state | e2e `capture.spec` "switch applies at once...", "chip shows the window state, not the setting"; unit `capture-protection` | pass | 2026-12-22 |
| 8 | Capture testing against supported capture apps | built-in self-test e2e `capture.spec` "self-test on this PC" | partly: self-test pass; real capture apps: needs user (M2) | 2026-12-22 |
| 9 | API failure shows a useful error | e2e `chat.spec` "a 401 fails the reply, and retry works after a new key"; unit `ai-errors`, `chat-ui` | pass (fake provider errors); a real bad key: needs user (M1) | 2026-12-22 |
| 10 | API keys not exposed to the renderer | e2e `credentials.spec` "bridge has exactly the four functions... no result holds the key", "no file holds the key"; `diagnostics.spec` log markers (no key in logs); `launch.spec` "no Node in the page" | pass | 2026-12-22 |
| 11 | Shutdown closes cleanly | e2e `lifecycle.spec` "quitting ends the process", close-hides-to-tray; unit `chat-service` shutdown saves running replies as stopped | pass; Windows sign-out/shutdown: needs user (M4) | 2026-12-22 |

## Issue 10 checks
| Check | How | Result |
|---|---|---|
| Log rotates at 1 MB, 3 files | unit `log.test` "rotates at the limit and keeps at most 3 files" (small limit injected) | pass |
| No marker in logs | unit `log.test` marker run (logger and chat service); e2e `diagnostics.spec` AC2 reads the real log file | pass |
| Fuses set on packaged app | `npm run package && npm run check:fuses`; a copy with `RunAsNode` flipped makes the script exit 1 (not committed) | pass |
| Clear-all moves window, empties `model_cache` | e2e `diagnostics.spec` AC4 | pass |
| Jump to latest, trimmed note | e2e `diagnostics.spec` AC5 (two tests) | pass |

## Issue 11 checks
| Check | How | Result |
|---|---|---|
| `npm run make` builds `SideglassSetup.exe` (148.9 MB, `out\make\squirrel.windows\x64\`); fuses unchanged | `npm run make`, `npm run check:fuses` | pass |
| Install, launch, uninstall (2026-12-22, this PC) | `SideglassSetup.exe --silent`: installed to `%LOCALAPPDATA%\sideglass`, Start menu shortcut `Programs\Sideglass\Sideglass.lnk`. `Update.exe --processStart Sideglass.exe`: app ran. `Update.exe --uninstall -s`: shortcut removed, `%APPDATA%\Sideglass` data kept | pass; Squirrel leaves `app-0.1.0\squirrel.exe`, one `.bin` and `.dead` in the install folder while it runs, removed by hand |
| Icons | unit `tray.test` asset paths; e2e `install.spec` AC3 (valid 7-size ico, tray images load); window icon is passed to the window | pass; look of the icon: needs user (M6) |
| Start with Windows | unit `login-item.test` (off by default, packaged toggle args, unpackaged never, stored value wins, reset); e2e `install.spec` AC4 (Settings toggle, restart, Clear all data) | pass; real login item: needs user (M6) |
| `--hidden` start | e2e `install.spec` AC5 | pass |

## Manual steps for the user
- **M1 Real replies and errors.** Settings: save a real OpenAI key and a real Anthropic key. Send one message to each,
  check text streams in and the reply is complete. Then save a wrong key and send: the error should name the key.
- **M2 Capture apps.** Follow [`capture-testing.md`](capture-testing.md) for each capture app you care about (for
  example OBS, Teams or Zoom screen share, Snipping Tool) with protection on and off. Note the Windows build.
- **M3 Shortcut and tray.** Press `Ctrl+Space` while another app has focus: window shows, press again: hides. Check it
  stays above a maximised browser. Use the tray icon: Show, Settings, Quit.
- **M4 Windows shutdown.** With a reply streaming, sign out or restart: Windows must not wait on Sideglass, and the
  partial reply should be kept as stopped on the next start.
- **M5 Installed build.** Run `out\Sideglass-win32-x64\Sideglass.exe` once and open the log at
  `%APPDATA%\Sideglass\logs\sideglass.log`: it should hold time, area and code only.

- **M6 Installed app.** Run `SideglassSetup.exe`, check the app icon in the taskbar and tray. Turn on "Start Sideglass
  when Windows starts", sign out and in: the app starts hidden, tray icon present, `Ctrl+Space` shows it. To remove:
  Settings > Apps > Sideglass. Uninstall keeps your data in `%APPDATA%\Sideglass`; use "Clear all data" first to remove it.

## Known limits
- The installer is not code signed (no certificate): Windows SmartScreen warns about an unknown publisher.
- The login item points at the versioned exe path (`app-x.y.z`); it needs the stub path when updates are added (out of scope).
- The "older messages were left out" note is not saved: after a restart it shows again only on the next send.
- `scripts/check-fuses.mjs` checks the five fuses only; the ASAR integrity digest itself is checked by Electron at run time.
