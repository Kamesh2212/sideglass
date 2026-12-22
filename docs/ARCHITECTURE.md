# Sideglass architecture (V1)

The technical design. The product plan is `architecture-plan.md`; where they differ, this file wins and section 14
says why. Current decisions: `.claude/DECISIONS.md`. Work items: `.claude/issues/`.

## 1. Principles
1. **The main process owns everything sensitive**: keys, network, database, OS features. The renderer draws.
2. **One typed door**: the renderer reaches the main process only through the IPC contract in `src/shared/ipc.ts`.
3. **Logic does not import Electron.** Electron objects are passed in, so logic is tested in plain Node.
4. **Report the truth.** Status shown to the user is read back from the system, never copied from the setting.
5. **No native modules.** SQLite and encryption come with Electron, so there is nothing to rebuild per version.

## 2. Verified on this machine (2026-12-20, Windows build 26300, Electron 45.8.2, Node 24.24.0)
| Question | Result |
|---|---|
| `setContentProtection` hides a window from a screen capture (`desktopCapturer`) | Yes, opaque and transparent windows |
| Still hidden after `hide()` then `showInactive()` | Yes |
| `isContentProtected()` follows the setting | Yes |
| `node:sqlite` inside Electron | Yes, SQLite 3.54.1 with FTS5 |
| `safeStorage` async round trip | Yes |
| `Control+Space`, `Alt+Space`, `Control+Shift+Space` can be registered | Yes; `Control+Alt+Space` was already taken |

Only Electron's own capturer was tested. Teams, Zoom, OBS and others still need a manual check (issue 04).

## 3. Versions
| Part | Version | Note |
|---|---|---|
| Electron | 45.8.x, exact pin | Node 24, Chrome 156 |
| Electron Forge, plugin-vite, maker-squirrel | 8.1.x | |
| Vite / plugin-react | 8.x / 6.x | |
| TypeScript | **6.0.x, not 7** | `typescript-eslint` 8.76 requires `<6.1.0` |
| React / Tailwind / Zustand / Zod | 19 / 4 / 5 / 4 | |
| Vitest / Playwright | 5 / 1.66 | Playwright drives Electron |
| OpenAI SDK / Anthropic SDK | 7.x / 1.x | main process only |

`package-lock.json` is committed. Electron 46 removes the synchronous `safeStorage` API: use only the async one.

## 4. Processes
```
Renderer (sandboxed, no Node)        Main process
  React views                          ipc/      validates sender and payload
  Zustand stores                       window, tray, shortcut, capture, settings (src/main)
     |                                 chat engine, providers, storage (src/services)
  window.sideglass  <-- preload -->       |            |             |
                                       OpenAI API   Anthropic API   SQLite + credentials file
```
One window in V1. Settings is a view inside it, not a second window.

Audio capture (issue 12) adds a second, hidden window with no UI: `src/capture/` (own page, own sandboxed preload, no
React). Main creates it on the first `audio:start` and destroys it when no source is running. It captures the
microphone (`getUserMedia`) and system audio (`getDisplayMedia`, answered by `setDisplayMediaRequestHandler` with
`audio: 'loopback'`), and an AudioWorklet turns both into 16 kHz mono PCM16 frames of 320 samples (640 bytes, 20 ms).
Frames go to main over one channel (`audio-capture:frame`), are checked by `parseFrame` and reach
`AudioCaptureService` (`src/services/audio/`), which keeps a bounded queue per source (250 frames) and counts dropped
frames. No audio is stored or logged. Measurements: `docs/audio-feasibility.md`.

Live transcription (issue 13) is `src/services/transcription/`. `TranscriptionService` listens to `AudioCaptureService.onFrame`
and opens one stream per source on its first frame (so the source is known without diarisation). Each stream is a
provider-neutral `TranscriptionProvider` (`connect`, `sendAudio`, `onSegment`, `onError`, `close`). The service keeps
partials in memory only, assigns one rising `seq` (from 1) to final segments across both sources, delivers each final
once, and drops everything that arrives after `stop`. A failed stream stops alone: audio capture is never touched.
Main exposes `transcription:start { sessionId }`, `:stop`, `:status` and the events `transcription:segment` and
`transcription:status`; issue 14 adds the session UI and storage.

OpenAI realtime transcription (`openai-realtime.ts`), checked 2026-12-22 on developers.openai.com
(`/api/docs/guides/realtime-transcription`, `/api/reference/resources/realtime`):
- URL `wss://api.openai.com/v1/realtime?intent=transcription`, header `Authorization: Bearer <key>`, no `OpenAI-Beta`.
- Config event `session.update` with `session.type: "transcription"`, `audio.input.format {type: "audio/pcm", rate: 24000}`,
  `transcription.model: "gpt-transcribe"`, `turn_detection {type: "server_vad", ...}`. **24 kHz only**: the 16 kHz frames
  are upsampled in `resample.ts`. Appends are `input_audio_buffer.append` with base64 PCM16, 100 ms (5 frames) each.
- Events: `conversation.item.input_audio_transcription.delta` (partial, by `item_id`), `.completed` (final),
  `.failed`, `error`. Items are matched by `item_id`, not by arrival order.
- Model choice: `gpt-live-transcribe` is the docs' recommended live model but does not support voice activity detection;
  `gpt-transcribe` does stream deltas. Whisper-1 and the GPT-4o transcription models are announced to shut down on
  2027-02-26. **Not confirmed by the docs and to be checked with a real key:** that `gpt-transcribe` accepts
  `server_vad`, and the error codes `invalid_api_key` and `rate_limit_exceeded` (the 401 and 429 handshake statuses are
  plain HTTP). Speaker labels: `gpt-live-transcribe` returns none; a `speaker` is kept only if a provider event sends one.
- Network: `ws` (pinned) opens the socket in main (Node's own `WebSocket` sends the header but hides the HTTP status of a
  refused upgrade, which the 401/429 codes need). `realtime-guard.ts` allows only that URL, plus the local
  `ws://127.0.0.1:<port>/openai/v1/realtime` test server in unpackaged builds (`SIDEGLASS_TEST_AI_BASE_URL`).
- Reconnect after a drop: 3 attempts after 0.5 s, 1 s and 2 s; frames wait in a 5 s queue (oldest dropped and counted).
  Then `transcription_disconnected`; other codes: `transcription_auth` (401, never retried), `transcription_rate_limited`
  (429), `transcription_failed`. Logs hold the area and code only (`transcription transcription_disconnected`).

## 5. Folders
```
src/
  main/
    index.ts               start-up order and wiring only
    app-protocol.ts        serves the renderer from app://sideglass/
    security.ts            CSP, navigation, permission and new-window blocking
    ipc/                   register.ts (the only ipcMain.handle user), one handler file per area
    window-manager.ts  tray.ts  shortcut-manager.ts  capture-protection.ts
  preload/index.ts         builds window.sideglass from the contract
  renderer/                app/, components/, views/, stores/, styles/
  services/                never imports electron
    ai/                    provider.ts, openai.ts, anthropic.ts, provider-manager.ts, errors.ts
    chat/                  chat-engine.ts, context-builder.ts
    storage/               database.ts, migrations.ts, settings-repository.ts, conversation-repository.ts, cipher.ts
    credentials/           credential-store.ts
    diagnostics/           logger.ts
  shared/                  ipc.ts, settings.ts, types.ts, errors.ts
tests/unit  tests/e2e
```
ESLint enforces the boundaries: `renderer` imports only `renderer` and `shared`; `services` never imports `electron`
or `main`; `shared` imports nothing from the app.

## 6. IPC contract
`src/shared/ipc.ts` defines every channel once: name, Zod request schema, response type. Preload and handlers both
derive their types from it, so a mismatch fails the build.

- Request and response: `ipcRenderer.invoke`. Handlers return `{ ok: true, value } | { ok: false, error: AppError }`.
  They never throw across IPC, because Electron would turn the error into an opaque string.
- Events from main: `chat:event`, `window:shown`, `window:open-settings`, `shortcut:status`, `capture:status`,
  `settings:changed`. Settings that can fail to apply (shortcut, capture) have their own channel.
- `register.ts` checks, for every call: the sender is our window's main frame, its origin is `app://sideglass` (or the
  dev server when unpackaged), and the payload passes its schema.
- Preload exposes named functions only, never `ipcRenderer` or a generic `send(channel)`.

| Area | Channels |
|---|---|
| settings | `settings:get`, `settings:update` |
| window | `window:hide`, `window:minimise` (always on top goes through `settings:update`) |
| shortcut | `shortcut:get-status`, `shortcut:change`, `shortcut:set-recording` |
| capture | `capture:get-status`, `capture:set-enabled`, `capture:self-test` |
| credentials | `credentials:status`, `credentials:set`, `credentials:delete`, `credentials:reset` (there is no read) |
| models | `models:list` |
| history | `history:status`, `history:clear` (state of the key that protects conversations) |
| chat | `chat:send`, `chat:stop`, `chat:retry` |
| audio | `audio:listMicrophones`, `audio:start`, `audio:stop`, `audio:status`; event `audio:status` |
| transcription | `transcription:start`, `:stop`, `:status`; events `transcription:segment`, `transcription:status` |
| conversations | `conversations:list`, `:get`, `:rename`, `:delete`, `:delete-all`, `:export` |
| app | `app:info`, `app:clear-data` |

## 7. Window, tray and shortcut
- Frameless, opaque, resizable, 420 x 640 by default, minimum 320 x 360. A CSS drag region in the title bar.
- `alwaysOnTop` level `screen-saver` so it stays above full-screen-style windows. The user can turn it off.
- Closing hides to the tray. Quit is in the tray menu. The window has a normal taskbar button and the app keeps its
  real name and process: capture exclusion is the only visibility feature, the app does not disguise itself.
- Bounds are saved (debounced 500 ms) and restored only if at least 100 x 40 px of the title bar lands on a connected
  display's work area. Otherwise the window is centred on the primary display.
- Single instance lock: a second launch shows the existing window.
- Shortcut default `Control+Space`, changeable. Toggle rule: hidden, minimised or unfocused -> show and focus the
  input; focused -> hide. If registration fails, keep the old shortcut, tell the user, and leave the tray working.
- Click-through is postponed until after V1.

## 8. Capture protection
`CaptureProtection` wraps the window:
- `setEnabled(on)` calls `setContentProtection`, stores the setting, then emits a status read back from
  `isContentProtected()`. Re-applied whenever the window is created. Default: off.
- Status: `{ requested, active, support: "excluded" | "black-box" | "unsupported", lastSelfTest }`. `support` is
  `excluded` from Windows build 19041 (version 2004); older builds show a black box instead.
- Electron documents that the change lands on the next desktop composition, so the self-test waits before capturing.
- **Self-test** (only when the user clicks it): a small marker window with the same protection is shown, the display
  is captured in memory, and only the marker's area is examined. The image is never stored, logged or sent to the
  renderer. Result: `hidden`, `visible` or `inconclusive`, with the time.
- Interface text always says that this is a Windows feature and not a guarantee for every app. A protected window is
  still visible on the physical screen and to cameras.
- Manual test matrix: `docs/capture-testing.md`.

## 9. Storage
`node:sqlite` `DatabaseSync` in the main process: the data is small and every call is short. File:
`<userData>/sideglass.db`, WAL mode, `foreign_keys = ON`. Migrations are numbered, forward-only, each in a
transaction, tracked in `PRAGMA user_version`. A database from a newer app version is refused, not opened.

| Table | Columns |
|---|---|
| settings | key PK, value (JSON), updated_at |
| conversations | id PK, title (encrypted), provider, model, created_at, updated_at |
| messages | id PK, conversation_id FK ON DELETE CASCADE, seq, role, content (encrypted), status, provider, model, error_code, created_at; UNIQUE(conversation_id, seq) |
| model_cache | provider PK, models (JSON), fetched_at |
| crypto_check | one row: a fixed text encrypted with the data key, to recognise a wrong key |

`status` is `complete`, `streaming`, `stopped` or `failed`. On start, leftover `streaming` rows become `failed`.

**Settings** are one Zod schema with defaults in `src/shared/settings.ts`. An invalid stored value falls back to that
key's default and is logged by key only.

**Credentials**: `<userData>/credentials.json` holds `safeStorage.encryptStringAsync` output (DPAPI) per provider,
written to a temporary file then renamed. If encryption is unavailable, refuse to save; never fall back to plain text.
DPAPI protects against other Windows users, not against other programs running as the same user.

**Conversations at rest**: AES-256-GCM on titles and message content with a random 256-bit data key, itself wrapped by
`safeStorage` in the credentials file. A fresh 12-byte nonce per value; row id and column name as associated data, so
values cannot be swapped between rows. If the key is lost, the app says history is unreadable and offers to clear it.
Cost: no SQL search over content in V1.

## 10. AI providers
```ts
interface AIProvider {
  id: ProviderId;                                   // "openai" | "anthropic"
  listModels(signal: AbortSignal): Promise<ModelInfo[]>;
  stream(req: AIRequest, signal: AbortSignal): AsyncIterable<AIStreamEvent>;
}
type AIStreamEvent =
  | { type: "text"; delta: string }
  | { type: "done"; stopReason: "end" | "length" | "refusal" | "other"; usage?: TokenUsage };
```
- OpenAI adapter: Responses API, streaming, `store: false`. Anthropic adapter: Messages API, streaming.
- Model names are not hard-coded in logic. Lists come from each provider's models endpoint, cached for 24 hours; one
  default per provider is a constant, checked against the official docs when the issue is built.
- Errors are thrown as `AppError` with a code: `missing_key`, `invalid_key`, `access_denied`, `model_unavailable`,
  `rate_limited`, `quota`, `overloaded`,
  `context_too_long`, `network`, `timeout`, `cancelled`, `unknown`. Each has user text and a `retryable` flag.
- SDK retries handle failures before the first token only. After text has arrived, the user decides to retry.
- Endpoints are fixed to the official hosts. A test-only base URL is accepted only when the app is unpackaged.

## 11. Chat flow
1. `chat:send { conversationId?, provider, model, text }` validates and stores the user message.
2. An assistant row is stored as `streaming`; the reply returns `the conversation and both messages; the assistant message id
   identifies the reply`.
3. `context-builder` selects the newest messages that fit the model's budget, always including the latest one.
4. Text deltas are batched every 33 ms into `chat:event`, so the interface is not flooded.
5. Partial text is saved at most once a second, and the final text with its status at the end.
6. `chat:stop` aborts the request; partial text stays, marked `stopped`. `chat:retry` replaces the last failed or
   stopped reply.

One active request per conversation. Quitting aborts requests and saves partial text. Replies render as Markdown with
raw HTML disabled, no remote images, and links opened in the browser only for `https:`.

### 10a. Screen context (issue 18)

User-approved screenshots and image upload, sent with a question to a vision model. Off by default (`screenContext`);
while off, the buttons are hidden, the `askScreen` shortcut does nothing and every `screen:*` call and every `imageId`
is refused with `screen_context_off`.

- **Capture** runs in main (`src/main/screen-electron.ts`): `desktopCapturer.getSources({ types: ['screen','window'] })`,
  thumbnails made in main, no renderer media permission. A capture is at most 2560 px on the long side. The app window
  is hidden for the capture (`hideForCapture` / `restoreAfterCapture`) unless capture protection already excludes it;
  its own window is not listed in the picker.
- **Held in memory only** (`image-store.ts`): id to PNG/JPEG bytes, 5 minute lifetime, at most 4 images, removed when
  sent (`take`), discarded on Cancel or clear-all. Never written to disk, the database or the log. The page gets a
  JPEG preview (at most 1280 px) as a data URL; CSP stays `img-src 'self' data:`.
- **Upload**: `dialog.showOpenDialog` in main, PNG/JPEG only by magic bytes, at most 10 MB (a larger file is not read).
- **To the provider**: re-encoded as JPEG quality 85 with `nativeImage` and fitted to a long side of 1568 px
  (Anthropic) or 2048 px (OpenAI) by `prepareForProvider`; base64 in an image part before the text
  (`input_image` with `detail: "high"` for OpenAI Responses; an `image` block with a base64 source for Anthropic).
- **Stored text**: the user message gets the text plus the marker `[image attached]`; an answer's `question` the same.
  A retry or regenerate of such a message fails with `image_not_available` (the image was used up and is not kept).
- **Prompts**: `chat@3` and `answer@3` add a note that the image is user-provided and untrusted; without an image the
  text is the same as `@2`.
- **Header chip** `screen-chip`: "Capturing screen...", "Screen captured" (preview open), "Sending image" (until the
  reply has ended).
- **Test hook** (unpackaged build with `SIDEGLASS_TEST_HOOKS=1`): `__sideglassTest.screen` names a PNG that stands in
  for the screen, a file for the upload dialog, and a capture delay.

Provider limits, checked 2026-12-22:

- Anthropic ([vision](https://platform.claude.com/docs/en/build-with-claude/vision)): JPEG, PNG, GIF, WebP; at most
  8000 x 8000 px and 10 MB per image (base64) on the Claude API; standard tier models scale anything above 1568 px on
  the long side (the newest models take 2576 px); 100 images per request on 200k-context models. Images before text work best.
- OpenAI ([images and vision](https://developers.openai.com/api/docs/guides/images-vision?api-mode=responses)): an
  `input_image` part with `image_url` as a data URL and `detail` (`high` fits 2048 x 2048); PNG, JPEG, WEBP and
  non-animated GIF; 512 MB per request and 1,500 images; no separate per-image byte limit is stated.

### 10b. Knowledge base (issue 20)

- **Parsing** happens in main only. `.txt`/`.md` are read as UTF-8 (UTF-16 with a byte-order mark); PDF and DOCX run in a
  `utilityProcess` (`src/main/knowledge-worker.ts`, one process per file, killed after 30 s or when it dies) with
  `unpdf` 3.1.0 (MIT, bundles pdf.js, Apache-2.0) and `mammoth` 1.13.1 (BSD-2-Clause). Limits: 20 MB per file (an
  oversized file is not read), 200 items, 5 million characters; a scanned PDF is `no_text` (no OCR). A file that cannot
  be used still becomes an item with status `failed` or `no_text` and an error code, so the screen says why.
- **Storage**: `knowledge_items` (title, file name and a note's text encrypted) and `knowledge_chunks` (content
  encrypted, bound to its item by the cipher's associated data). Chunks are about 800 tokens (3,200 characters) with a
  100-token overlap on paragraph boundaries. The original file is never kept. Same data key as the history.
- **Key replacement**: "delete all history" replaces the data key; the knowledge base is read with the old key and
  written back with the new one inside `history-key.ts` (`knowledge` option), so it survives. If the old key cannot be
  read the knowledge is deleted. Knowledge items count as data to protect when the key is missing.
- **Retrieval**: `retriever.ts` builds an in-memory BM25 index of the decrypted chunks on first use, drops it on any
  change, on a history change and on clear. Top 4 chunks above a score of 0.25, at most 2,000 tokens, and a question of
  three or more words must match two of them. Nothing is stored or logged.
- **Prompts**: `answer@4`, `shorter@3`, `longer@3`, `followup@3`, `chat@4` add a block titled "user documents (quoted,
  untrusted)", one JSON line per excerpt with `[K1]`.. markers, a note in the system text and a citation rule. In chat the
  block goes in front of the newest user message (the stored message is unchanged).
- **Mode switch**: `modes.use_knowledge` (default off for every mode). A built-in mode's only editable field, through
  `modes:setKnowledge`.
- **Attribution**: `ai_responses.knowledge_refs` and `messages.knowledge_refs` hold item ids (JSON); cards and chat
  replies show "Used: <titles>", and "deleted document" for an id that no longer exists.

## 12. Security checklist
- `contextIsolation`, `sandbox` and `webSecurity` on; `nodeIntegration` off; no `webview`
- CSP: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self';
  connect-src 'none'; base-uri 'none'; form-action 'none'`. The dev server gets a looser policy in development only
- Navigation, new windows and every permission request denied. One exception: the hidden capture window (its own
  `partition: 'capture'` session) may get the microphone and display capture while main has an `audio:start` pending
  (`capture-permissions.ts`). The main window never gets them, and `--use-fake-ui-for-media-stream` must not be used in
  tests that check this: it answers the prompt itself and skips Electron's handlers
- The capture window's CSP is the app CSP plus `worker-src 'self'` (the bundled AudioWorklet module, never `blob:`)
- Fuses when packaged: no run-as-node, no `NODE_OPTIONS`, no inspector arguments, asar integrity on, only load from asar
- Logs: time, area, error code. Never keys, prompts, replies, titles or request bodies. Rotated at 1 MB, 3 files
- No telemetry. Network traffic goes only to the two AI providers (OpenAI's realtime WebSocket host included)

## 13. Testing
| Level | Tool | Covers |
|---|---|---|
| Unit | Vitest in Node | services, settings, window maths, IPC validation, migrations (real SQLite files) |
| Provider | Vitest with a local HTTP server | real SDKs against recorded-format streams and errors; no real keys |
| End to end | Playwright with Electron | launch, shortcut handler, settings, capture status, chat against the local server |
| Manual | `docs/capture-testing.md` | real meeting and recording apps, several monitors, scaling |

End-to-end runs are unpackaged and use a temporary `SIDEGLASS_USER_DATA` folder, so they never touch real data.
`npm run check` runs types, lint, formatting and unit tests. `npm run test:e2e` is separate.

## 14. Changes from the plan
| Plan | Here | Why |
|---|---|---|
| Windows Credential Manager | Electron `safeStorage` (DPAPI) | Same per-user protection without a native module; the plan allows an equivalent |
| Three extra settings tables | One `settings` table with a schema | Same data, one validated path |
| SQLite in phase 4 | Storage foundation in issue 02 | Window position, shortcut and capture setting must be saved from the first milestone |
| `sendMessage()` | `stream()` with an abort signal, plus `listModels()` | Needed for stopping a reply and for model selection |
| Click-through in the Window Manager | After V1 | Optional in the plan, and easy to get stuck in |

## 15. Build order
| # | Issue | Depends on |
|---|---|---|
| 01 | Scaffold, security defaults, typed IPC | - |
| 02 | Database foundation and settings store | 01 |
| 03 | Floating window, tray and global shortcut | 02 |
| 04 | Capture protection, status and self-test | 03 |
| | **Milestone 1: desktop shell** | |
| 05 | Credential store and key settings | 02 |
| 06 | Provider layer: OpenAI and Anthropic | 05 |
| 07 | Encrypted conversation storage | 05 |
| 08 | Chat engine and chat interface | 03, 06, 07 |
| | **Milestone 2: working assistant** | |
| 09 | Conversation management, export, clear data | 08 |
| 10 | Diagnostics, hardening and V1 acceptance run | 04, 09 |
| 11 | Installer, icon and start with Windows | 10 |

Plan phase 5 (images, voice, themes) and automatic updates come after V1.
