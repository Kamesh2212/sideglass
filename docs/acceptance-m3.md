# Milestone 3 acceptance record (meeting assistant, issues 12-23)

Checked on 2026-12-22 on Windows 11 (build 26300), branch `worktree-agent-aaa938de45e8f4d85`.
Automated: `npm run check` (94 files, 1378 unit tests pass, 2 skipped) and the full `npm run test:e2e` (165 tests: 161 pass, 4 fail only because the desktop was locked; includes `npm run package` and `npm run check:fuses`).
Nothing here used a real API key, a real provider or a real meeting. The Windows session was **locked** during the run.
Four e2e tests need an unlocked desktop (screen capture and clipboard) and fail only for that
reason; they are listed under "Needs an unlocked desktop" and were not changed.

Result words: **pass** = proven by the named test or step; **needs user** = cannot be proven without a real key, a real
meeting or real hardware, steps below; **needs unlocked desktop** = rerun `npm run test:e2e` with the screen unlocked;
**known limit** = works as designed, with a limit that is written down.

## Issue 12: audio capture
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 12.1 | Hidden sandboxed capture window; 16 kHz mono PCM16 20 ms frames | e2e `audio.spec` AC1 (mic frames, window closes on stop), "capture window is sandboxed and exposes only its three bridge functions"; unit `pcm`, `audio-capture-service` | pass | 2026-12-22 |
| 12.2 | `AudioCaptureService` start/stop/pause/resume, bounded buffer, dropped count, never logs audio | unit `audio-capture-service`, `audio-handlers`; e2e `transcription.spec` AC6 (no audio in the log) | pass | 2026-12-22 |
| 12.3 | Unplugged or denied device gives a recoverable error | e2e `audio.spec` AC3 (unknown microphone, device goes away, start again recovers); unit `audio-capture-service` | pass; a real permission denial is only unit-tested | 2026-12-22 |
| 12.4 | Measured 10 minutes, CPU and memory, in `docs/audio-feasibility.md` | `docs/audio-feasibility.md` (done in issue 12); the 60-minute soak below repeats it for the whole app | pass | 2026-12-22 |
| 12.5 | Unit tests for conversion and buffer; e2e with fake devices | unit `pcm`, `audio-capture-service`; e2e `audio.spec` (7 tests, Chromium fake device) | pass | 2026-12-22 |

## Issue 13: streaming transcription
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 13.1 | `TranscriptionProvider` interface | `src/services/transcription/types.ts`; unit `transcription-service` uses a fake provider through it | pass | 2026-12-22 |
| 13.2 | OpenAI realtime adapter, key used in main only | unit `transcription-openai`, `transcription-support`; e2e `transcription.spec` AC1+AC2 (auth header seen by the fake server) | pass against a fake server; the real service with `gpt-transcribe` + server VAD: **needs user** (M-A) | 2026-12-22 |
| 13.3 | Partials in memory, finals once, rising seq | unit `transcription-service`; e2e `transcription.spec` AC1+AC2 | pass | 2026-12-22 |
| 13.4 | Bounded reconnect; stop closes and drops late segments | unit `transcription-reconnect`; e2e `transcription.spec` AC3, AC4 | pass | 2026-12-22 |
| 13.5 | Tests against a local fake WebSocket server | `tests/support/fake-realtime-server.ts` used by the unit and e2e tests above; 401 and 429 in e2e AC5 | pass | 2026-12-22 |
| 13.6 | Speaker labels only when the provider sends them | unit `transcription-openai` "keeps a speaker only when the provider sent one" | pass (real labels: **needs user**, M-A) | 2026-12-22 |

## Issue 14: sessions, transcripts, listening UI
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 14.1 | Tables, encrypted text, cascade delete | unit `session-repository`, `database`; e2e `sessions.spec` (delete, clear all data) | pass | 2026-12-22 |
| 14.2 | `SessionManager` state machine | unit `session-manager` | pass | 2026-12-22 |
| 14.3 | Indicator always visible (text and colour); pause/resume/stop; never starts by itself | e2e `sessions.spec` "Listen shows the banner and live lines...", "banner and the tray say listening in compact mode too"; unit `sessions-store` | pass | 2026-12-22 |
| 14.4 | Transcript panel; list, reopen, rename, delete, export | e2e `sessions.spec` (reopen after restart, rename, export Markdown and JSON, delete) | pass | 2026-12-22 |
| 14.5 | Source settings; capture stops on quit and window close | e2e `sessions.spec` "quitting while listening stops and saves the session"; unit `session-manager` | pass | 2026-12-22 |
| 14.6 | Microphone test, nothing saved | e2e `sessions.spec` "microphone test shows changing levels and stops after 5 seconds", "refused while a session listens"; unit `mic-test-retention` | pass | 2026-12-22 |
| 14.7 | Retention setting | e2e `sessions.spec` "retention setting deletes old sessions when Sideglass starts", "forever keeps everything"; unit `mic-test-retention` | pass | 2026-12-22 |

## Issue 15: question detection
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 15.1 | Stage A rules on a fixture set | unit `detection-rules` (recall 0.96, reject 0.98 on 93 cases) | pass | 2026-12-22 |
| 15.2 | Stage B small model, validated JSON | unit `detection-classifier`; e2e `detection.spec` "an invalid model answer makes no card and does not stop listening" | pass with a fake model; real model ids and replies: **needs user** (M-B) | 2026-12-22 |
| 15.3 | Dedup key; events stored encrypted | unit `detection-repository`, `detection-service`; e2e `detection.spec` (events persist and reopen) | pass | 2026-12-22 |
| 15.4 | Settings: on/off (off by default), types, confidence | e2e `detection.spec` "settings are off by default, persist, and the model can be changed", "with detection off no model request is made" | pass | 2026-12-22 |

## Issue 16: context, prompts, live answers
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 16.1 | `ContextManager`, 30-90 s, token budget | unit `context-manager` | pass | 2026-12-22 |
| 16.2 | Versioned prompts, untrusted content delimited | unit `prompts` | pass | 2026-12-22 |
| 16.3 | Answer card: stream, copy, regenerate, shorter, longer, follow-up, stored with the event | e2e `answers.spec` AC3, AC5, AC7; unit `answer-service`, `answer-repository`, `answers-store` | pass; Copy to the real clipboard: **needs unlocked desktop** (`modes.spec` AC4 Copy) | 2026-12-22 |
| 16.4 | Auto answers only when enabled; AI failure never stops listening; no provider switch | e2e `answers.spec` "with auto-answer off the card has an Answer button", "a failing AI call shows the error, listening continues, and Regenerate recovers" | pass | 2026-12-22 |
| 16.5 | Prompt regression tests | unit `prompts`, `answer-service` | pass | 2026-12-22 |
| 16.6 | Prompts say to admit doubt and not invent facts | unit `prompts` | pass; how a real model behaves: **needs user** (M-B) | 2026-12-22 |

## Issue 17: modes
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 17.1 | `modes` table, five built-ins, custom modes | e2e `modes.spec` "five built-in modes exist and cannot be changed or deleted", "custom modes: create with validation, edit, duplicate and delete"; unit `mode-repository` | pass | 2026-12-22 |
| 17.2 | Mode picker; choice remembered | e2e `modes.spec` "the selected mode shapes the next live answer and chat message... and persists"; unit `modes-ui` | pass | 2026-12-22 |
| 17.3 | Structured sections for coding, design, debugging; code blocks with Copy | unit `prompts`, `modes-ui`; e2e `modes.spec` "code blocks have a working Copy button" | pass; the Copy button writing to the clipboard: **needs unlocked desktop** | 2026-12-22 |
| 17.4 | Hint-only option; never claims code was run | unit `prompts` | pass | 2026-12-22 |

## Issue 18: screen context
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 18.1 | Off by default; capture only on user action; preview with Send / Cancel | e2e `screen.spec` "capture, preview, Cancel discards, Send attaches the image", "Cancel really discards the image in the main process"; unit `screen`, `screen-store` | pass with a test screen; a real screen or window capture: **needs unlocked desktop** and **needs user** (M-C) | 2026-12-22 |
| 18.2 | Resized within provider limits, sent through both providers, nothing saved | e2e `screen.spec` "no image bytes reach the data folder, the database or the log"; unit `screen` | pass; vision answers from real models: **needs user** (M-B) | 2026-12-22 |
| 18.3 | Visible indicator while capturing | e2e `screen.spec` (chip shows each step) | pass | 2026-12-22 |
| 18.4 | Vision model instead of OCR | design decision (`DECISIONS.md`) | pass | 2026-12-22 |
| 18.5 | Image upload through the same preview | e2e `screen.spec` "an upload goes through the same preview; other files are refused by content" | pass | 2026-12-22 |

## Issue 19: meeting summaries
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 19.1 | Summary, topics, decisions, actions, open questions, risks, on stop or on request | e2e `notes.spec` AC4+AC1+AC2, "summarize-on-stop writes the notes when the session stops"; unit `notes-generator` | pass with a fake model; real summaries: **needs user** (M-B) | 2026-12-22 |
| 19.2 | Follow-up draft; notes editable, encrypted | e2e `notes.spec` "edits persist encrypted across a restart", "the follow-up draft is generated from the notes, copied and edited"; unit `notes-repository`, `notes-ui` | pass; the Copy step of the draft test: **needs unlocked desktop** | 2026-12-22 |
| 19.3 | Long transcripts summarised in chunks | unit `notes-service`, `notes-generator` | pass | 2026-12-22 |
| 19.4 | Export notes with the transcript | e2e `notes.spec` "the Markdown and JSON export hold the notes and the draft"; unit `session-notes-export` | pass | 2026-12-22 |

## Issue 20: knowledge base
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 20.1 | Notes and .txt, .md, .pdf, .docx with a size limit; parsers in a worker | e2e `knowledge.spec` "txt, md, pdf and docx become ready; wrong, oversize, binary, broken and text-less files get clear statuses"; unit `knowledge-parsers`, `knowledge-parser-host` | pass | 2026-12-22 |
| 20.2 | Chunks stored encrypted; delete removes item and chunks | e2e `knowledge.spec` "delete removes the item and its chunks", "no document text reaches the database file or the log"; unit `knowledge-repository`, `knowledge-chunker` | pass | 2026-12-22 |
| 20.3 | In-memory BM25 retrieval | unit `knowledge-retriever`, `knowledge-service` | pass | 2026-12-22 |
| 20.4 | Per-mode switch; answers say which items they used | e2e `knowledge.spec` AC3 and AC3+AC4 tests | pass | 2026-12-22 |

## Issue 21: search, themes, diagnostics
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 21.1 | In-memory search index, nothing readable on disk | e2e `search.spec` (finds every kind, "nothing searchable is on disk", a clear drops the index, main stays responsive); unit `search-index`, `search-ui` | pass | 2026-12-22 |
| 21.2 | Light, dark, follow Windows | e2e `theme.spec`; unit `theme-service`, `theme-contrast` | pass; how it looks: **needs user** | 2026-12-22 |
| 21.3 | Diagnostics screen, copy without sensitive data | e2e `diagnostics-view.spec` AC5; `diagnostics.spec`; unit `diagnostics` | pass | 2026-12-22 |

## Issue 23: transparent overlay, click-through, keyboard
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 23.1 | Opacity 100..30%, applied at once, saved | e2e `overlay.spec` AC1; unit `overlay-settings` | pass | 2026-12-22 |
| 23.2 | Click-through with shortcut, marker, always off at start | e2e `overlay.spec` AC2 (shortcut and tray) | pass for the state; real clicks passing to another app: **needs user** (M-D) | 2026-12-22 |
| 23.3 | Compact bar grows and shrinks | e2e `overlay.spec` AC5 | pass; the bar at 100% and 125% display scale: **needs user** (M-D) | 2026-12-22 |
| 23.4 | Move, show/hide, scroll shortcuts, configurable | e2e `overlay.spec` AC3, AC4, AC7; unit `shortcut-manager`, `window-bounds` | pass (run through the functions the shortcuts call); pressing the 8 shortcuts system-wide: **needs user** (M-D) | 2026-12-22 |
| 23.5 | Capture protection, always on top, bounds work with transparency | e2e `overlay.spec` AC6 | **needs unlocked desktop** (the self-test cannot see the corner while locked) | 2026-12-22 |

## Issue 22: metrics, hardening, this record
| # | Criterion | How checked | Result | Date |
|---|---|---|---|---|
| 22.1 | First-token, total ms and tokens for chat and answers; transcription p50/p95 per session; totals shown | unit `chat-service` ("stores first-token ms, total ms and the provider token counts"), `answer-service`, `transcription-service` (latency), `transcription-openai` (speech_stopped), `session-manager` (stored on stop), `usage`, `metrics-stats`; e2e `diagnostics-view.spec` "issue 22 AC2: usage view totals the last 7 and 30 days" | pass | 2026-12-22 |
| 22.2 | 60-minute session: memory and CPU bounded | `npm run soak` (below) | pass (60 min, memory growth main 11.5 MB / capture 6.6 MB, 0 dropped frames, no errors) | 2026-12-22 |
| 22.3 | Uninstall option keep / delete | unit `uninstall-policy` (31 tests: guard refuses everything but a folder directly inside `%APPDATA%`, junctions, UNC, drive roots, `..`), `squirrel`; e2e `uninstall-policy.spec` (setting, marker file, restart) | pass for the setting, the marker and the guard; a real install and uninstall: **needs user** (see below) | 2026-12-22 |
| 22.4 | This record | this file | pass | 2026-12-22 |
| 22.5 | Opt-in local crash reports | unit `crash-reports` (off by default writes nothing; name and code only, never the message); e2e `crash-reports.spec` (off by default; with it on, a forced renderer crash writes exactly one line) | pass | 2026-12-22 |
| 22.6 | Flaky e2e tests made reliable | `audio.spec` sandbox test waits for the capture window and its bridge; `overlay.spec` AC3 and AC5 and `lifecycle.spec` AC4 poll the real condition instead of reading once; three full runs (below) | pass: three consecutive full runs where only the 4 locked-desktop tests failed (161 pass each time) | 2026-12-22 |

## Issue 24: automatic updates

| AC | Check | Result |
| --- | --- | --- |
| 1 | `tests/unit/updater.test.ts` (off by default, 30 s and 6 h schedule, manual check, feed URL, fake updater); e2e `update.spec` | pass |
| 2 | e2e `update.spec`: notice, Later, Restart now disabled while listening (and `busy` from the API), no restart on its own | pass |
| 3 | `tests/unit/login-item.test.ts`: stable `Update.exe --processStart Sideglass.exe --process-start-args --hidden`, old entry migrated or removed | pass |
| 4 | `tests/unit/update-guard.test.ts`: feed host allowed only while updates are on; test feed only `http://127.0.0.1:<port>/` | pass |
| 5 | `docs/releasing.md` written; `npm run make` run for versions 0.1.0 and 0.1.1 (each gives `RELEASES`, full nupkg, `SideglassSetup.exe`, no delta) | pass |
| 5 | Local N -> N+1 update on this PC | **not run: user step** |

Why the local update run was not done here: Squirrel's `SideglassSetup.exe` always installs into the real
`%LOCALAPPDATA%\sideglass` and writes a Start menu shortcut and an uninstall entry, and Start with Windows writes the real
`HKCU` Run key. A throwaway location is not possible, so it is left for you:
1. Build N and N+1 as in `docs/releasing.md` (bump the version, `npm run make`, copy the three files to two folders).
2. Serve N+1's folder: `npx http-server <folder> -p 5123`. Install N: `SideglassSetup.exe --silent`.
3. Start the installed app with `SIDEGLASS_UPDATE_FEED_TEST=http://127.0.0.1:5123/`, add a note or a conversation, turn on
   Settings > Updates, turn on Start with Windows, press "Check for updates". Expect "Update ready - restart to apply".
4. "Restart now". Expect version N+1 in Settings, the conversation still there, and in Task Manager > Startup an entry
   that runs `Update.exe` (not `app-x.y.z\Sideglass.exe`).
5. Uninstall (`Update.exe --uninstall -s` or Settings > Apps). Expect the Start with Windows entry gone.
6. Error codes: with the server stopped the result reads `update_offline`; with an empty folder, `update_no_release`.

Verified on 2026-12-22: `https://github.com/Kamesh2212/sideglass/releases/latest/download/RELEASES` answers 404 (no release
exists), so a real check today ends in `update_no_release`. Whether Squirrel follows GitHub's redirect for the real feed
is **unverified** until a first release is published; if it fails, the fallback is a plain static folder on any HTTPS host
(change `UPDATE_FEED_URL`).

## Soak run (60 minutes)
Run: `npm run package`, then `npm run soak` (`scripts/soak-session.mjs`) on 2026-12-22, 60 minutes, real time. The app
listened to Chromium's fake microphone with a fake realtime transcription server and fake model answers, all on this PC.
Time cannot be sped up (the fake microphone runs in real time), so the load was raised instead: one utterance per second
of audio (about 4x a real meeting) and a detected question with a streamed answer every 12 s. Detection and auto-answer
were on. One sample per minute from `app.getAppMetrics()` (working set; CPU is the average since the last sample).

| Measure | Result | Limit |
|---|---|---|
| Main process memory | 136.6 MB at minute 5, peak growth 11.5 MB, end growth 11.5 MB | under 50 MB after minute 5 |
| Capture window memory | 99.1 MB at minute 5, peak growth 6.6 MB, end growth 5.6 MB | under 50 MB after minute 5 |
| Window renderer memory | 116.2 MB at minute 5, peak growth 6.7 MB | (not limited, shown for reference) |
| All processes together | 612.5 MB at minute 5, growth 20 MB | (reference) |
| CPU, main / capture window | average 0.1% / 0.1%, highest sample 0.1% | bounded |
| Frames | 179981 received of 180000 expected, 0 dropped (0.000%) | at most 0.1% dropped |
| Stored | 3350 transcript lines, 279 detected questions, 279 of 279 answers complete, database 1.5 MB | |
| Transcription latency (speech stopped to final text, fake server) | p50 0 ms, p95 1 ms over 3349 lines | recorded; a real provider will be slower |
| Errors | none (no source or stream error, no page error, no error line in the log); the session stayed `listening` all hour | none |

**Pass.** The per-minute samples are in the run output; to repeat: `npm run package && npm run soak`
(`-- --minutes 5` for a short run). Real-provider latency and a real meeting with system audio: **needs user** (M-A, M-C).

## Needs an unlocked desktop (rerun `npm run test:e2e` with the screen unlocked)
These fail only because Windows was locked: `capture.spec` AC3 and AC4 (the self-test window cannot be seen),
`overlay.spec` AC6 (same self-test), `modes.spec` AC4 "Copy" (clipboard write is refused while locked) and `notes.spec`
AC6 "copied draft" (same).

## Manual steps for the user
Never type keys into a chat: enter them in Settings yourself.
- **M-A Real transcription.** Put an OpenAI key in Settings, press Listen with the microphone, speak. Check that text
  appears with `gpt-transcribe` and server VAD, and that a second voice gets a speaker label only if OpenAI sends one.
  If the model name or the VAD setting is refused, change the one constant `TURN_DETECTION` / the model id in
  `src/services/transcription/openai-realtime.ts`. Check the new numbers in Settings > Diagnostics > Usage (transcription p95).
- **M-B Real models.** With real OpenAI and Anthropic keys: ask a question in each, turn on detection and auto-answer and
  say a question aloud, take one screenshot and send it with a question, stop a session with "summarize on stop" on,
  turn on a mode with knowledge. Check the answers, the "unsure" wording, vision and the summary. Check Usage shows tokens.
- **M-C Real meeting and screen.** Join a real meeting with system audio and check both voices are transcribed. Take one
  real screen capture and one window capture (Ctrl+Alt+S). Check capture exclusion in Teams, Zoom and Meet: see
  [docs/capture-testing.md](capture-testing.md).
- **M-D Overlay.** Press all 8 shortcuts in other apps, turn on click-through over another app and check clicks pass,
  look at the compact bar at 100% and 125% display scale, and the theme in light and dark.
- **M-E Install and uninstall.** Run `npm run make`, then `SideglassSetup.exe`. In Settings > Data choose "Delete my
  data", uninstall (Settings > Apps, or `Update.exe --uninstall -s`) and check `%APPDATA%\Sideglass` is gone and nothing
  else in `%APPDATA%` changed. Repeat once with "Keep my data" and check the folder stays. This was **not** run
  overnight: the install is a real change to this PC and the "delete" step removes the real data folder of any
  installed copy.

## Known limits (from the board's review log)
- Squirrel cannot ask during uninstall, so the choice is made earlier in Settings and stored as a marker file in the data
  folder. If Windows or another tool deletes that file, uninstall keeps the data.
- `gpt-transcribe` with server VAD and the error code names of the real transcription service are unverified.
- OpenAI small-model ids for detection are unconfirmed; detection falls back to the chat model.
- The installer is not code signed (see `docs/releasing.md`).
- The `trimmed` note of a long chat is lost after a restart.
- Real `desktopCapturer` with window hide and restore has only been run through the test hook; a failed `askScreen` is
  only logged.
- Images stay in memory for 5 minutes, at most 4.
- No Summarize button in the listening view (summaries run on stop or from the session view).
- Transcription latency (p50/p95) is measured from the provider's "speech stopped" event to the final text; a provider that
  does not send that event gives no latency numbers.
- Time cannot be sped up for the soak run (Chromium's fake microphone is real-time), so it ran for the full hour with
  four times the usual number of utterances.
- Loopback start can delay microphone frames by about 1 s (a burst, no loss).
- A permission denial for the microphone is only unit-tested.
