import { z } from 'zod';
import { SHORTCUT_NAMES, type ShortcutName } from './shortcut';
import {
  ChatEventSchema,
  ChatRetryRequestSchema,
  ChatSendRequestSchema,
  ChatStartedSchema,
  ChatStopRequestSchema,
  ConversationsGetRequestSchema,
  ConversationWithMessagesSchema,
  type ChatEvent,
  type ChatSendRequest,
  type ChatRetryRequest,
  type ChatStarted,
  type ConversationWithMessages,
} from './chat';
import {
  ConversationSchema,
  ConversationsDeleteRequestSchema,
  ConversationsExportRequestSchema,
  ConversationsRenameRequestSchema,
  ExportResultSchema,
  MessageSchema,
  type Conversation,
  type ExportFormat,
  type ExportResult,
  type Message,
} from './conversations';
import { DiagnosticsCopyResultSchema, DiagnosticsReportSchema, type DiagnosticsReport } from './diagnostics';
import { UninstallPolicySchema, UninstallSetRequestSchema, type UninstallPolicy } from './uninstall';
import { UpdateStatusSchema, type UpdateStatus } from './update';
import { ResolvedThemeSchema, type ResolvedTheme } from './theme';
import { SearchRequestSchema, SearchResultSchema, type SearchRequest, type SearchResult } from './search';
import { DetectedEventSchema, type DetectedEvent } from './detection';
import {
  AnswerDeltaEventSchema,
  AnswerFinishedEventSchema,
  AnswerResponseSchema,
  AnswersRefineRequestSchema,
  AnswersSessionRequestSchema,
  AnswersStartRequestSchema,
  AnswerStartedEventSchema,
  type AnswerDeltaEvent,
  type AnswerResponse,
  type AnswersRefineRequest,
  type AnswersStartRequest,
} from './answers';
import {
  ModeSchema,
  ModeInputSchema,
  ModesIdRequestSchema,
  ModesSetKnowledgeRequestSchema,
  ModesUpdateRequestSchema,
  type Mode,
  type ModeInput,
  type ModesUpdateRequest,
} from './modes';
import { ModelListSchema, ModelsListRequestSchema, type ModelList } from './ai';
import {
  AudioStartRequestSchema,
  AudioStatusSchema,
  AudioStopRequestSchema,
  type AudioSource,
  MicrophoneInfoSchema,
  type AudioStatus,
  type MicrophoneInfo,
} from './audio';
import { CaptureStatusSchema, type CaptureStatus } from './capture';
import {
  ScreenCaptureRequestSchema,
  ScreenDiscardRequestSchema,
  ScreenImageSchema,
  ScreenPhaseSchema,
  ScreenSourceSchema,
  type ScreenImage,
  type ScreenPhase,
  type ScreenSource,
} from './screen';
import {
  TranscriptionStartRequestSchema,
  TranscriptionStatusSchema,
  TranscriptSegmentSchema,
  type TranscriptSegment,
  type TranscriptionStatus,
} from './transcription';
import {
  CredentialsDeleteRequestSchema,
  CredentialsSetRequestSchema,
  CredentialsStatusSchema,
  type CredentialsStatus,
} from './credentials';
import {
  SessionPartialSchema,
  SessionRuntimeSchema,
  SessionSchema,
  SessionSegmentEventSchema,
  SessionsExportRequestSchema,
  SessionsIdRequestSchema,
  SessionsRenameRequestSchema,
  SessionWithSegmentsSchema,
  type Session,
  type SessionPartial,
  type SessionRuntime,
  type SessionSegmentEvent,
  type SessionWithSegments,
} from './sessions';
import {
  NotesRecordSchema,
  NotesSessionRequestSchema,
  NotesStateSchema,
  NotesUpdateRequestSchema,
  type NotesRecord,
  type NotesState,
  type NotesUpdateRequest,
} from './notes';
import {
  KnowledgeAddNoteRequestSchema,
  KnowledgeAddResultSchema,
  KnowledgeIdRequestSchema,
  KnowledgeItemSchema,
  KnowledgePreviewSchema,
  KnowledgeRenameRequestSchema,
  KnowledgeUpdateNoteRequestSchema,
  type KnowledgeAddNoteRequest,
  type KnowledgeAddResult,
  type KnowledgeItem,
  type KnowledgePreview,
  type KnowledgeUpdateNoteRequest,
} from './knowledge';
import type { Result } from './errors';
import { HistoryStateSchema, type HistoryState } from './history';
import { ProviderIdSchema, type ProviderId } from './providers';
import { RendererSettingsPatchSchema, SettingsSchema, type Settings } from './settings';

export const AppInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  electron: z.string(),
  windowsBuild: z.number().int().nonnegative(),
});
export type AppInfo = z.infer<typeof AppInfoSchema>;

/**
 * Every IPC channel, defined once: its Zod request schema and its response schema (used for the type).
 * Handlers, preload and renderer all derive their types from this object.
 */
export const ShortcutStatusSchema = z.object({ accelerator: z.string(), registered: z.boolean() });
export type ShortcutStatus = z.infer<typeof ShortcutStatusSchema>;
export const ShortcutNameSchema = z.enum(SHORTCUT_NAMES);
/** The state of every shortcut, by name. */
export const ShortcutStatusesSchema = z.record(ShortcutNameSchema, ShortcutStatusSchema);
export type ShortcutStatuses = z.infer<typeof ShortcutStatusesSchema>;
export const ScrollEventSchema = z.strictObject({ direction: z.enum(['up', 'down']) });
export type ScrollEvent = z.infer<typeof ScrollEventSchema>;

export const contract = {
  'app:info': { request: z.undefined(), response: AppInfoSchema },
  // Opens an https link in the default browser. Main re-checks the URL; the page is not trusted to have done so.
  'app:openExternal': { request: z.strictObject({ url: z.string().max(10_000) }), response: z.undefined() },
  'settings:get': { request: z.undefined(), response: SettingsSchema },
  'settings:update': { request: RendererSettingsPatchSchema, response: SettingsSchema },
  'window:hide': { request: z.undefined(), response: z.undefined() },
  'window:minimise': { request: z.undefined(), response: z.undefined() },
  // Click-through is never stored: it is off at every start. The page only shows whether it is on.
  // Compact mode: the page asks for the full size (a reply started, the window was focused) or the bar (Esc, idle).
  // Does nothing unless the compact setting is on. `window:get-collapsed` says whether the window is a bar now.
  'window:set-expanded': { request: z.strictObject({ expanded: z.boolean() }), response: z.undefined() },
  'window:get-collapsed': { request: z.undefined(), response: z.boolean() },
  'window:get-click-through': { request: z.undefined(), response: z.boolean() },
  'shortcut:get-status': { request: z.undefined(), response: ShortcutStatusesSchema },
  // Fails with `invalid_shortcut`, `shortcut_conflict` (another of ours has it) or `shortcut_unavailable`.
  'shortcut:change': {
    request: z.strictObject({ name: ShortcutNameSchema, accelerator: z.string().min(1).max(64) }),
    response: ShortcutStatusesSchema,
  },
  'shortcut:set-recording': { request: z.strictObject({ active: z.boolean() }), response: z.undefined() },
  'capture:get-status': { request: z.undefined(), response: CaptureStatusSchema },
  'capture:set-enabled': { request: z.strictObject({ enabled: z.boolean() }), response: CaptureStatusSchema },
  'capture:self-test': { request: z.undefined(), response: CaptureStatusSchema },
  // There is no channel that returns a key. The page sees only the state and the last 4 characters.
  'credentials:status': { request: z.undefined(), response: CredentialsStatusSchema },
  'credentials:set': { request: CredentialsSetRequestSchema, response: CredentialsStatusSchema },
  'credentials:delete': { request: CredentialsDeleteRequestSchema, response: CredentialsStatusSchema },
  'credentials:reset': { request: z.undefined(), response: CredentialsStatusSchema },
  // The state of the key that protects saved conversations. `status` tries again when the history is locked.
  'history:status': { request: z.undefined(), response: HistoryStateSchema },
  // Deletes every saved conversation and makes a new key. The way out of a locked history; also "delete all history".
  'history:clear': { request: z.undefined(), response: HistoryStateSchema },
  // Never fails because of the provider: `error` inside the result says what went wrong and the list still has a model.
  'models:list': { request: ModelsListRequestSchema, response: ModelListSchema },
  // The reply streams as `chat:event`; these return as soon as the messages are stored, before the request starts.
  'chat:send': { request: ChatSendRequestSchema, response: ChatStartedSchema },
  // Resolves with the stopped message once it is stored, or null when nothing was running.
  'chat:stop': { request: ChatStopRequestSchema, response: MessageSchema.nullable() },
  'chat:retry': { request: ChatRetryRequestSchema, response: ChatStartedSchema },
  'conversations:get': { request: ConversationsGetRequestSchema, response: ConversationWithMessagesSchema },
  'conversations:latest': { request: z.undefined(), response: ConversationWithMessagesSchema.nullable() },
  // Newest first, no messages. Fails with `history_locked` while the history cannot be read.
  'conversations:list': { request: z.undefined(), response: z.array(ConversationSchema) },
  'conversations:rename': { request: ConversationsRenameRequestSchema, response: ConversationSchema },
  // Stops a running reply in it first.
  'conversations:delete': { request: ConversationsDeleteRequestSchema, response: z.null() },
  // The save dialog and the file write happen in main; the content never reaches the page.
  'conversations:export': { request: ConversationsExportRequestSchema, response: ExportResultSchema },
  // History, both API keys, settings and the model cache. The app keeps running.
  'app:clearAllData': { request: z.undefined(), response: z.null() },
  // Audio capture (issue 12). Capture starts only on these explicit calls; no audio ever reaches the page.
  'audio:listMicrophones': { request: z.undefined(), response: z.array(MicrophoneInfoSchema) },
  // Fails with `audio_permission_denied`, `audio_device_lost`, `audio_unavailable` or `audio_loopback_unsupported`.
  'audio:start': { request: AudioStartRequestSchema, response: AudioStatusSchema },
  'audio:stop': { request: AudioStopRequestSchema, response: AudioStatusSchema },
  'audio:status': { request: z.undefined(), response: AudioStatusSchema },
  // Microphone test (issue 14): a level meter for 5 seconds on the chosen microphone. Levels arrive as `audio:level`;
  // nothing is stored or sent to any provider. Fails with `busy` while a session listens, or an `audio_*` code.
  'audio:testLevel': { request: z.strictObject({ active: z.boolean() }), response: z.undefined() },
  // Live transcription (issue 13). Starts listening to the running audio sources; each source opens its own stream when
  // its first frame arrives. Segments and failures arrive as events; a stream that fails stops alone, audio keeps going.
  'transcription:start': { request: TranscriptionStartRequestSchema, response: TranscriptionStatusSchema },
  'transcription:stop': { request: z.undefined(), response: TranscriptionStatusSchema },
  'transcription:status': { request: z.undefined(), response: TranscriptionStatusSchema },
  // Listening sessions (issue 14). Capture starts only on `sessions:start`. A call that does not fit the state fails
  // with `session_invalid_state`; start can also fail with `missing_key`, `history_locked`, `no_audio_source` or an
  // `audio_*` code. Each returns the new state; changes also arrive as `sessions:state`.
  'sessions:start': { request: z.undefined(), response: SessionRuntimeSchema },
  'sessions:pause': { request: z.undefined(), response: SessionRuntimeSchema },
  'sessions:resume': { request: z.undefined(), response: SessionRuntimeSchema },
  'sessions:stop': { request: z.undefined(), response: SessionRuntimeSchema },
  'sessions:active': { request: z.undefined(), response: SessionRuntimeSchema },
  // Newest first, no segments. Fails with `history_locked` while the history cannot be read.
  'sessions:list': { request: z.undefined(), response: z.array(SessionSchema) },
  'sessions:get': { request: SessionsIdRequestSchema, response: SessionWithSegmentsSchema },
  'sessions:rename': { request: SessionsRenameRequestSchema, response: SessionSchema },
  // Stops it first when it is the active session.
  'sessions:delete': { request: SessionsIdRequestSchema, response: z.null() },
  // The save dialog and the file write happen in main; the content never reaches the page.
  'sessions:export': { request: SessionsExportRequestSchema, response: ExportResultSchema },
  // Meeting notes (issue 19). One job per session. `generate` and `draft` return the running state at once; progress
  // arrives as `notes:state` and the saved result as `notes:updated`. Fail with `not_found`, `invalid_request` (nothing
  // to summarise), `busy` (a job already runs) or `history_locked`; a failing AI call ends the job as `failed`.
  'notes:generate': { request: NotesSessionRequestSchema, response: NotesStateSchema },
  'notes:draft': { request: NotesSessionRequestSchema, response: NotesStateSchema },
  'notes:stop': { request: NotesSessionRequestSchema, response: NotesStateSchema },
  // Null when the session has no notes.
  'notes:get': { request: NotesSessionRequestSchema, response: NotesRecordSchema.nullable() },
  // The user's edits of the notes or the draft. Saved encrypted; the notes count as edited from then on.
  'notes:update': { request: NotesUpdateRequestSchema, response: NotesRecordSchema },
  // Knowledge base (issue 20). `add` opens the file dialog in main (multi-select); the files are read and parsed there,
  // so their content never passes through the page. A file that cannot be used still becomes an item, with status
  // `failed` or `no_text` and a code. Fails with `knowledge_limit` (200 items) or `history_locked`. Every change also
  // arrives as `knowledge:changed`.
  // Issue 21: the index lives in main, in memory; `history_locked` while the history is locked.
  // The colours now in use: `dark` or `light`, after the setting and Windows have been taken into account.
  // Issue 21: states, numbers and codes only; never a key, a title, a prompt, a reply or a transcript.
  'diagnostics:get': { request: z.undefined(), response: DiagnosticsReportSchema },
  // Copies the same report as plain text; the text is returned too, so the page can show that it worked.
  'diagnostics:copy': { request: z.undefined(), response: DiagnosticsCopyResultSchema },
  // Issue 22: what the uninstaller does with the data folder. Kept in a marker file, not in the database.
  'uninstall:get': { request: z.undefined(), response: UninstallPolicySchema },
  'uninstall:set': { request: UninstallSetRequestSchema, response: UninstallPolicySchema },
  // Issue 24: automatic updates. `check` does nothing while updates are off; `restart` is refused with `busy` while
  // listening and with `session_invalid_state` when no update is ready. Nothing restarts without this call.
  'update:status': { request: z.undefined(), response: UpdateStatusSchema },
  'update:check': { request: z.undefined(), response: UpdateStatusSchema },
  'update:restart': { request: z.undefined(), response: z.undefined() },
  'theme:get': { request: z.undefined(), response: ResolvedThemeSchema },
  'search:query': { request: SearchRequestSchema, response: z.array(SearchResultSchema) },
  'knowledge:add': { request: z.undefined(), response: KnowledgeAddResultSchema },
  'knowledge:addNote': { request: KnowledgeAddNoteRequestSchema, response: KnowledgeItemSchema },
  'knowledge:updateNote': { request: KnowledgeUpdateNoteRequestSchema, response: KnowledgeItemSchema },
  'knowledge:list': { request: z.undefined(), response: z.array(KnowledgeItemSchema) },
  'knowledge:rename': { request: KnowledgeRenameRequestSchema, response: KnowledgeItemSchema },
  'knowledge:delete': { request: KnowledgeIdRequestSchema, response: z.null() },
  // The first chunk of an item, and for a note its whole text.
  'knowledge:preview': { request: KnowledgeIdRequestSchema, response: KnowledgePreviewSchema },
  // Question detection (issue 15). Fails with `history_locked` while the history cannot be read.
  'detection:list': {
    request: z.strictObject({ sessionId: z.string().min(1).max(100) }),
    response: z.array(DetectedEventSchema),
  },
  'detection:dismiss': { request: z.strictObject({ id: z.string().min(1).max(100) }), response: DetectedEventSchema },
  // The model detection uses now: the saved choice, or the automatic default. Never makes a request to a provider.
  'detection:model': {
    request: z.undefined(),
    response: z.strictObject({ provider: ProviderIdSchema, model: z.string(), automatic: z.boolean() }),
  },
  // Live answers (issue 16). The text streams as `answers:delta`; these return once the response is stored, before
  // the request starts. Fail with `not_found`, `invalid_request`, `history_locked` or `storage_failed`; a failing AI
  // call is not a failure of the call: the response ends as `failed` with its `errorCode`.
  'answers:start': { request: AnswersStartRequestSchema, response: AnswerResponseSchema },
  'answers:refine': { request: AnswersRefineRequestSchema, response: AnswerResponseSchema },
  // Resolves with the stopped response once it is stored, or null when nothing was running.
  'answers:stop': { request: AnswersSessionRequestSchema, response: AnswerResponseSchema.nullable() },
  // In the order they were made. Fails with `history_locked` while the history cannot be read.
  'answers:list': { request: AnswersSessionRequestSchema, response: z.array(AnswerResponseSchema) },
  // Modes (issue 17). Built-in modes cannot be updated or deleted (`invalid_request`); duplicate one to change it.
  // Every change also arrives as `modes:changed`. Modes are settings-like and not encrypted: no history key needed.
  'modes:list': { request: z.undefined(), response: z.array(ModeSchema) },
  'modes:create': { request: ModeInputSchema, response: ModeSchema },
  'modes:update': { request: ModesUpdateRequestSchema, response: ModeSchema },
  // Deleting the selected mode selects the default one.
  // The only change a built-in mode allows (and a custom one too): its "use knowledge" switch.
  'modes:setKnowledge': { request: ModesSetKnowledgeRequestSchema, response: ModeSchema },
  'modes:delete': { request: ModesIdRequestSchema, response: z.null() },
  'modes:duplicate': { request: ModesIdRequestSchema, response: ModeSchema },
  // Screen context (issue 18). All of them fail with `screen_context_off` while the setting is off. Images stay in the
  // main process; the page gets a preview and an id. `capture_failed` when a screen cannot be read.
  'screen:listSources': { request: z.undefined(), response: z.array(ScreenSourceSchema) },
  'screen:capture': { request: ScreenCaptureRequestSchema, response: ScreenImageSchema },
  // The file dialog opens in main. Null when the user cancelled; `image_invalid` for a file that is not PNG or JPEG
  // within 10 MB.
  'screen:upload': { request: z.undefined(), response: ScreenImageSchema.nullable() },
  // Forgets an image the user did not send. Always allowed.
  'screen:discard': { request: ScreenDiscardRequestSchema, response: z.null() },
} as const;

/** Events sent from the main process to the page: event name to payload schema. */
export const events = {
  'settings:changed': SettingsSchema,
  'window:shown': z.undefined(),
  'window:open-settings': z.undefined(),
  'shortcut:status': ShortcutStatusesSchema,
  // A scroll shortcut was pressed: the page scrolls its answer area.
  'window:scroll': ScrollEventSchema,
  'window:click-through': z.boolean(),
  // The window became a bar (true) or full size (false).
  'window:collapsed': z.boolean(),
  'capture:status': CaptureStatusSchema,
  'credentials:changed': CredentialsStatusSchema,
  'history:changed': HistoryStateSchema,
  'chat:event': ChatEventSchema,
  // After a conversation was created, renamed or deleted, or all data was cleared. The page reloads its list.
  'conversations:changed': z.undefined(),
  'audio:status': AudioStatusSchema,
  // `level` is 0..1 (RMS of the last 100 ms). `active` is false once the test has ended (after 5 s, or stopped).
  'audio:level': z.strictObject({ level: z.number().min(0).max(1), active: z.boolean() }),
  // Partials (`isFinal` false, `seq` 0) replace each other by `id`; each final arrives once with a rising `seq`.
  'transcription:segment': TranscriptSegmentSchema,
  'transcription:status': TranscriptionStatusSchema,
  'sessions:state': SessionRuntimeSchema,
  // A final line, stored. `liveId` is the id its partials had.
  'sessions:segment': SessionSegmentEventSchema,
  // The line being spoken; empty text clears it. Never stored.
  'sessions:partial': SessionPartialSchema,
  // The progress of a notes job: running with its step, idle when it ended or was stopped, or failed with a code.
  'notes:state': NotesStateSchema,
  // The notes or the draft of a session were saved by a job.
  'notes:updated': NotesRecordSchema,
  // A question or request was detected in the running session and stored.
  'detection:event': DetectedEventSchema,
  // An answer was stored and its request is starting (by the user, or automatically for a detected question).
  'answers:started': AnswerStartedEventSchema,
  'answers:delta': AnswerDeltaEventSchema,
  // The answer ended: complete, stopped or failed. The stored response, with its full text.
  'answers:finished': AnswerFinishedEventSchema,
  // A knowledge item was added, changed or deleted, or all data was cleared. The page reloads the list.
  'knowledge:changed': z.undefined(),
  // The colours in use changed: the setting, or Windows when the setting is `system`.
  'theme:changed': ResolvedThemeSchema,
  'update:changed': UpdateStatusSchema,
  // A mode was created, changed, deleted or duplicated, or all data was cleared. The page reloads the list.
  'modes:changed': z.undefined(),
  // A capture is being taken (`capturing`) or is over (`idle`).
  'screen:state': ScreenPhaseSchema,
  // The shortcut took a capture of the screen under the window; the page opens the preview.
  'screen:captured': ScreenImageSchema,
} as const;

export type Events = typeof events;
export type EventName = keyof Events;
export type EventPayload<N extends EventName> = z.infer<Events[N]>;

export type Contract = typeof contract;
export type Channel = keyof Contract;
export type RequestOf<C extends Channel> = z.infer<Contract[C]['request']>;
export type ResponseOf<C extends Channel> = z.infer<Contract[C]['response']>;

export type Handlers = {
  [C in Channel]: (request: RequestOf<C>) => ResponseOf<C> | Promise<ResponseOf<C>>;
};

/** The object the preload exposes as `window.sideglass`. Named functions only. */
export interface SideglassApi {
  app: {
    info(): Promise<Result<ResponseOf<'app:info'>>>;
    /** Only `https:` links of at most 2048 characters open; anything else returns an error. */
    openExternal(url: string): Promise<Result<undefined>>;
    /** Deletes history, both keys, settings and the model cache. */
    clearAllData(): Promise<Result<null>>;
  };
  settings: {
    get(): Promise<Result<Settings>>;
    update(patch: RequestOf<'settings:update'>): Promise<Result<Settings>>;
    /** Returns the function that stops listening. The listener gets the new settings only, never the Electron event. */
    onChanged(listener: (settings: Settings) => void): () => void;
  };
  window: {
    hide(): Promise<Result<undefined>>;
    minimise(): Promise<Result<undefined>>;
    getClickThrough(): Promise<Result<boolean>>;
    setExpanded(expanded: boolean): Promise<Result<undefined>>;
    getCollapsed(): Promise<Result<boolean>>;
    onCollapsed(listener: (collapsed: boolean) => void): () => void;
    /** Fires when click-through is switched on or off (by its shortcut or the tray). */
    onClickThrough(listener: (on: boolean) => void): () => void;
    /** Fires when the window is shown, so the page can focus its main control. */
    onShown(listener: () => void): () => void;
    /** Fires when the tray's Settings item is chosen. */
    onOpenSettings(listener: () => void): () => void;
    /** Fires when a scroll shortcut is pressed. */
    onScroll(listener: (event: ScrollEvent) => void): () => void;
  };
  shortcut: {
    getStatus(): Promise<Result<ShortcutStatuses>>;
    change(name: ShortcutName, accelerator: string): Promise<Result<ShortcutStatuses>>;
    setRecording(active: boolean): Promise<Result<undefined>>;
    onStatus(listener: (status: ShortcutStatuses) => void): () => void;
  };
  capture: {
    getStatus(): Promise<Result<CaptureStatus>>;
    setEnabled(enabled: boolean): Promise<Result<CaptureStatus>>;
    selfTest(): Promise<Result<CaptureStatus>>;
    onStatus(listener: (status: CaptureStatus) => void): () => void;
  };
  credentials: {
    status(): Promise<Result<CredentialsStatus>>;
    set(provider: ProviderId, key: string): Promise<Result<CredentialsStatus>>;
    delete(provider: ProviderId): Promise<Result<CredentialsStatus>>;
    reset(): Promise<Result<CredentialsStatus>>;
    onChanged(listener: (status: CredentialsStatus) => void): () => void;
  };
  history: {
    status(): Promise<Result<HistoryState>>;
    clear(): Promise<Result<HistoryState>>;
    onChanged(listener: (state: HistoryState) => void): () => void;
  };
  models: {
    /** `refresh` skips a fresh cache and asks the provider, which also tells whether the key works. */
    list(provider: ProviderId, refresh?: boolean): Promise<Result<ModelList>>;
  };
  chat: {
    /** Returns once the messages are stored; the reply arrives through `onEvent`. */
    send(request: ChatSendRequest): Promise<Result<ChatStarted>>;
    /** The stopped message, or null when no reply was running. */
    stop(conversationId: string): Promise<Result<Message | null>>;
    retry(request: ChatRetryRequest): Promise<Result<ChatStarted>>;
    onEvent(listener: (event: ChatEvent) => void): () => void;
  };
  conversations: {
    get(id: string): Promise<Result<ConversationWithMessages>>;
    latest(): Promise<Result<ConversationWithMessages | null>>;
    list(): Promise<Result<Conversation[]>>;
    rename(id: string, title: string): Promise<Result<Conversation>>;
    delete(id: string): Promise<Result<null>>;
    export(id: string, format: ExportFormat): Promise<Result<ExportResult>>;
    onChanged(listener: () => void): () => void;
  };
  audio: {
    listMicrophones(): Promise<Result<MicrophoneInfo[]>>;
    start(source: AudioSource, deviceId?: string): Promise<Result<AudioStatus>>;
    stop(source: AudioSource): Promise<Result<AudioStatus>>;
    status(): Promise<Result<AudioStatus>>;
    onStatus(listener: (status: AudioStatus) => void): () => void;
    testLevel(active: boolean): Promise<Result<undefined>>;
    onLevel(listener: (event: { level: number; active: boolean }) => void): () => void;
  };
  transcription: {
    start(sessionId: string): Promise<Result<TranscriptionStatus>>;
    stop(): Promise<Result<TranscriptionStatus>>;
    status(): Promise<Result<TranscriptionStatus>>;
    onSegment(listener: (segment: TranscriptSegment) => void): () => void;
    onStatus(listener: (status: TranscriptionStatus) => void): () => void;
  };
  sessions: {
    start(): Promise<Result<SessionRuntime>>;
    pause(): Promise<Result<SessionRuntime>>;
    resume(): Promise<Result<SessionRuntime>>;
    stop(): Promise<Result<SessionRuntime>>;
    active(): Promise<Result<SessionRuntime>>;
    list(): Promise<Result<Session[]>>;
    get(id: string): Promise<Result<SessionWithSegments>>;
    rename(id: string, title: string): Promise<Result<Session>>;
    delete(id: string): Promise<Result<null>>;
    export(id: string, format: ExportFormat): Promise<Result<ExportResult>>;
    onState(listener: (runtime: SessionRuntime) => void): () => void;
    onSegment(listener: (segment: SessionSegmentEvent) => void): () => void;
    onPartial(listener: (partial: SessionPartial) => void): () => void;
  };
  detection: {
    list(sessionId: string): Promise<Result<DetectedEvent[]>>;
    dismiss(id: string): Promise<Result<DetectedEvent>>;
    model(): Promise<Result<ResponseOf<'detection:model'>>>;
    onEvent(listener: (event: DetectedEvent) => void): () => void;
  };
  notes: {
    generate(sessionId: string): Promise<Result<NotesState>>;
    draft(sessionId: string): Promise<Result<NotesState>>;
    stop(sessionId: string): Promise<Result<NotesState>>;
    get(sessionId: string): Promise<Result<NotesRecord | null>>;
    update(request: NotesUpdateRequest): Promise<Result<NotesRecord>>;
    onState(listener: (state: NotesState) => void): () => void;
    onUpdated(listener: (record: NotesRecord) => void): () => void;
  };
  diagnostics: {
    get(): Promise<Result<DiagnosticsReport>>;
    copy(): Promise<Result<{ text: string }>>;
  };
  uninstall: {
    get(): Promise<Result<UninstallPolicy>>;
    set(policy: UninstallPolicy): Promise<Result<UninstallPolicy>>;
  };
  update: {
    status(): Promise<Result<UpdateStatus>>;
    check(): Promise<Result<UpdateStatus>>;
    restart(): Promise<Result<undefined>>;
    onChanged(listener: (status: UpdateStatus) => void): () => void;
  };
  theme: {
    get(): Promise<Result<ResolvedTheme>>;
    onChanged(listener: (theme: ResolvedTheme) => void): () => void;
  };
  search: {
    query(request: SearchRequest): Promise<Result<SearchResult[]>>;
  };
  knowledge: {
    add(): Promise<Result<KnowledgeAddResult>>;
    addNote(request: KnowledgeAddNoteRequest): Promise<Result<KnowledgeItem>>;
    updateNote(request: KnowledgeUpdateNoteRequest): Promise<Result<KnowledgeItem>>;
    list(): Promise<Result<KnowledgeItem[]>>;
    rename(id: string, title: string): Promise<Result<KnowledgeItem>>;
    delete(id: string): Promise<Result<null>>;
    preview(id: string): Promise<Result<KnowledgePreview>>;
    onChanged(listener: () => void): () => void;
  };
  answers: {
    start(request: AnswersStartRequest): Promise<Result<AnswerResponse>>;
    refine(request: AnswersRefineRequest): Promise<Result<AnswerResponse>>;
    stop(sessionId: string): Promise<Result<AnswerResponse | null>>;
    list(sessionId: string): Promise<Result<AnswerResponse[]>>;
    onStarted(listener: (response: AnswerResponse) => void): () => void;
    onDelta(listener: (event: AnswerDeltaEvent) => void): () => void;
    onFinished(listener: (response: AnswerResponse) => void): () => void;
  };
  modes: {
    list(): Promise<Result<Mode[]>>;
    create(input: ModeInput): Promise<Result<Mode>>;
    update(request: ModesUpdateRequest): Promise<Result<Mode>>;
    setKnowledge(id: string, useKnowledge: boolean): Promise<Result<Mode>>;
    delete(id: string): Promise<Result<null>>;
    duplicate(id: string): Promise<Result<Mode>>;
    onChanged(listener: () => void): () => void;
  };
  screen: {
    listSources(): Promise<Result<ScreenSource[]>>;
    capture(sourceId: string): Promise<Result<ScreenImage>>;
    upload(): Promise<Result<ScreenImage | null>>;
    discard(imageId: string): Promise<Result<null>>;
    onState(listener: (phase: ScreenPhase) => void): () => void;
    onCaptured(listener: (image: ScreenImage) => void): () => void;
  };
}
