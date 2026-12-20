# Architecture plan: Windows desktop AI assistant (prototype V1)

Tidied copy of the user's rough plan, 2026-12-20. Current decisions are in `.claude/DECISIONS.md`.

## 1. Product vision
A lightweight Windows 10/11 app giving access to GPT and Claude through a floating window, without a browser tab.
1. Floating AI interface: compact window above other applications
2. Multiple AI providers: OpenAI and Anthropic
3. Window controls: show, hide, minimise, reposition
4. Screen-capture controls: Windows-supported exclusion with clear status and limitations
5. Local persistence: conversations and settings

## 2. Architecture
- Electron main process: window lifecycle, shortcuts, IPC, security
- Renderer (React, over secure IPC): chat, settings, model selector, streaming
- Native Windows: capture controls, window affinity, display state
- AI service layer: provider abstraction, streaming, error handling
- Local storage (SQLite): conversations, preferences, metadata
- External: OpenAI and Anthropic APIs

## 3. Stack
| Layer | Technology |
|---|---|
| Desktop runtime | Electron |
| Frontend | React, TypeScript, Tailwind CSS |
| State | Zustand |
| AI | OpenAI SDK, Anthropic SDK |
| Database | SQLite |
| Credentials | Windows Credential Manager |
| Build | Electron Forge |
| Testing | Vitest, Playwright |

Capture exclusion uses `mainWindow.setContentProtection(true)` (Windows `WDA_EXCLUDEFROMCAPTURE`) and is checked
with `mainWindow.isContentProtected()`. It is a configurable privacy feature, not assumed to work with every
capture application.

## 4. Modules
1. Window Manager: always on top, transparent or opaque, drag, position, resize, show/hide, optional click-through
   (disabled while interacting)
2. Capture Protection: configure and report the content-protection state
3. AI Provider Manager: connect, authenticate and communicate with GPT and Claude
4. Chat Engine: messages, streaming, cancellation, context
5. Keyboard Manager: global shortcuts and window controls
6. Storage Manager: conversations, preferences, settings
7. Settings Manager: models, themes, shortcuts, privacy
8. Diagnostics Manager: errors, API failures, capture-protection test results

```ts
interface AIProvider {
  id: "openai" | "anthropic";
  sendMessage(messages: ChatMessage[], options: AIRequestOptions): AsyncIterable<AIStreamEvent>;
}
```
Each provider implements this independently, using the OpenAI Responses API and the Anthropic Messages API.

## 5. Data flow
`Ctrl+Space` > Keyboard Manager > Window Manager > chat interface > prompt > Chat Engine > selected provider
adapter > AI API > streamed response > chat interface and Storage Manager.

1. User opens the assistant; the last conversation loads
2. User selects GPT or Claude and enters a prompt
3. Chat Engine validates it; Provider Manager sends it
4. The response streams in and the conversation is saved locally

Also: stop an ongoing response, retry failed requests.

## 6. Database
| Table | Fields |
|---|---|
| conversations | id, title, provider, created_at |
| messages | id, conversation_id, role, content, created_at |
| user_settings | key, value, updated_at |
| provider_settings | provider, selected_model |
| shortcut_settings | action, shortcut |
| privacy_settings | capture_protection_enabled |

API keys go in Windows Credential Manager or an equivalent secure store, never in the database.
Provide: delete conversation, delete all history, export conversation, clear local application data.

## 7. Folder structure
```
src/
  main/       index.ts, window-manager.ts, capture-protection.ts, shortcut-manager.ts, ipc-handlers.ts
  preload/    index.ts
  renderer/   components/ (ChatWindow, MessageList, ChatInput, ModelSelector, SettingsPanel .tsx),
              pages/, hooks/, stores/, styles/
  services/
    ai/       provider.ts, openai.ts, anthropic.ts, provider-manager.ts
    storage/  database.ts, conversation-repository.ts
  shared/     types.ts, constants.ts
tests/  resources/  package.json  tsconfig.json  README.md
```
The renderer gets no unrestricted OS access: context isolation, sandboxing, restricted IPC handlers, strict input
validation.

## 8. Phases
1. Desktop foundation: Electron, React and TypeScript, floating window, always on top, shortcuts, drag and resize.
   Deliverable: working desktop shell
2. AI integration: OpenAI, Anthropic, model selection, streaming, conversation history, error handling.
   Deliverable: functioning assistant
3. Windows integration: content protection, status indicator, on/off setting, capture-method tests, multi-monitor
   tests. Deliverable: tested capture-exclusion behaviour
4. Persistence and security: SQLite, secure key storage, conversation management, settings persistence, IPC
   validation. Deliverable: persistent, secure app
5. Advanced: image and screenshot input, voice input, multiple conversations, custom shortcuts, themes
6. Packaging: installer, icon and branding, startup preferences, updates, performance and compatibility testing

## 9. Security and privacy
| Area | Requirement |
|---|---|
| API keys | Secure credential storage |
| Local database | Protect sensitive data at rest |
| Network | HTTPS |
| IPC | Validate every incoming request |
| Renderer | No direct Node.js access |
| Permissions | Minimum required |
| Logs | Never log API keys, or sensitive prompts by default |
| Capture exclusion | Clearly report whether it is enabled |

Capture exclusion does not guarantee that a meeting participant cannot see the app. Test each supported
application and use the feature consistently with meeting and workplace policies.

## 10. V1 acceptance criteria
| Test | Expected result |
|---|---|
| Launch | Opens without errors |
| Floating window | Appears above ordinary windows |
| Keyboard shortcut | Opens and hides the assistant |
| GPT and Claude | Both generate responses |
| Streaming | Displays incremental output |
| Conversation history | Survives restart |
| Capture protection | Reports the actual state |
| Capture testing | Tested against supported capture applications |
| API failure | Displays a useful error |
| API key security | Keys are not exposed to the renderer |
| Shutdown | Closes cleanly |

## 11. V1 scope
Floating chat interface, GPT and Claude selection, global shortcut, always-on-top window, configurable capture
exclusion, streaming, local history, settings and API key management.

## 12. References
- https://www.electronjs.org/docs/latest/api/browser-window
- https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity
- https://www.electronjs.org/docs/latest/tutorial/security/
- https://developers.openai.com/api/docs/guides/migrate-to-responses
- https://platform.claude.com/docs/en/build-with-claude/streaming

## 13. Build order
Desktop shell first. First milestone: a Windows executable that launches a floating, draggable, always-on-top
React window, supports `Ctrl+Space`, and has a configurable, verifiable capture-protection setting. Only then build
the chat engine. The first version stays local-first with no custom backend.
