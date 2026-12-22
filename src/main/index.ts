import squirrelHandled from 'electron-squirrel-startup';
import {
  app,
  autoUpdater,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  clipboard,
  nativeTheme,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
} from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { contract } from '../shared/ipc';
import { APP_ORIGIN, APP_SCHEME, createAppProtocolHandler, DEV_CSP } from './app-protocol';
import { removeAiEnvironment } from './ai-env';
import { initLog, createLogger, log, readRecentLog } from './log';
import { createModelCacheRepository } from '../services/storage/model-cache-repository';
import { createCaptureProtection } from './capture-protection';
import { runSelfTest } from './capture-self-test';
import { createSelfTestDeps } from './capture-self-test-electron';
import { createAppHandlers, parseWindowsBuild } from './ipc/app-handlers';
import { createAudioHandlers } from './ipc/audio-handlers';
import { createTranscriptionHandlers } from './ipc/transcription-handlers';
import { createDetectionHandlers } from './ipc/detection-handlers';
import { createAnswerHandlers } from './ipc/answers-handlers';
import { DEFAULT_MODELS } from '../shared/ai';
import { AppFailure } from '../shared/errors';
import { createNotesHandlers } from './ipc/notes-handlers';
import { createKnowledgeHandlers } from './ipc/knowledge-handlers';
import { createKnowledgeParser } from './knowledge-process';
import { createNotesService, type NotesService } from '../services/notes/notes-service';
import { createModeHandlers } from './ipc/modes-handlers';
import { createSessionHandlers } from './ipc/session-handlers';
import { createMicTestHandlers } from './ipc/mic-test-handlers';
import { createCaptureHandlers } from './ipc/capture-handlers';
import { createScreenHandlers } from './ipc/screen-handlers';
import { createElectronSources, createFilePicker, createNativeCodec } from './screen-electron';
import { createImageStore } from '../services/screen/image-store';
import { createScreenService } from '../services/screen/screen-service';
import { randomUUID } from 'node:crypto';
import { clearAllData } from './clear-data';
import { createChatHandlers } from './ipc/chat-handlers';
import { createConversationHandlers } from './ipc/conversation-handlers';
import { writeTextFileAtomic } from './export-file';
import { createCredentialHandlers } from './ipc/credential-handlers';
import { createDiagnosticsHandlers } from './ipc/diagnostics-handlers';
import { collectDiagnostics } from './diagnostics';
import { createCrashLogger, createCrashReporter, crashLogPath } from './crash-reports';
import { collectUsage } from '../services/metrics/usage';
import { createThemeHandlers } from './ipc/theme-handlers';
import { createThemeService } from './theme-service';
import { createSearchHandlers } from './ipc/search-handlers';
import { createHistoryHandlers, withHistoryRefresh } from './ipc/history-handlers';
import { createModelHandlers } from './ipc/model-handlers';
import { createEmitter } from './ipc/emit';
import { registerHandlers } from './ipc/register';
import { isTrustedFrame, originOf } from './ipc/sender';
import { createSettingsHandlers } from './ipc/settings-handlers';
import { createShortcutHandlers } from './ipc/shortcut-handlers';
import { createWindowHandlers } from './ipc/window-handlers';
import { createCaptureWindow } from './capture-window';
import { createCapturePermissions } from './capture-permissions';
import { startAudioProbe } from './audio-probe';
import { applySecurity } from './security';
import { createSettingsService } from './settings-service';
import { createServices } from './services';
import { createShortcutManager } from './shortcut-manager';
import { APP_ICON, assetPath, TRAY_ICON } from './assets';
import { onSquirrelEvent, updateExePath } from './squirrel';
import { createUpdater, type AutoUpdaterLike } from './updater';
import { resolveUpdateFeed } from './update-guard';
import { createUpdateHandlers } from './ipc/update-handlers';
import { EventEmitter } from 'node:events';
import { deleteUserDataIfChosen, readUninstallPolicy, writeUninstallPolicy } from './uninstall-policy';
import { HIDDEN_ARG, loginItemLaunch, startLoginItem } from './login-item';
import { installTestHooks, type TestHooks } from './test-hooks';
import { buildTrayMenuTemplate, createTray, type TrayHandle } from './tray';
import { resolveUserDataOverride } from './user-data';
import { createWindowManager, type WindowManager } from './window-manager';
import { createAudioCaptureService } from '../services/audio/audio-capture-service';
import { resolveRealtimeUrl } from '../services/ai/endpoints';
import { createOpenAIRealtimeProvider } from '../services/transcription/openai-realtime';
import { createTranscriptionService, type TranscriptionService } from '../services/transcription/transcription-service';
import { createMicTest } from '../services/sessions/mic-test';
import { purgeExpiredSessions } from '../services/sessions/retention';
import { createAnswerService, type AnswerService } from '../services/answers/answer-service';
import { createDetectionService, type DetectionService } from '../services/detection/detection-service';
import { defaultDetectionModel } from '../services/detection/models';
import { createSessionManager, type SessionManager } from '../services/sessions/session-manager';
import type { ChatService } from '../services/chat/chat-service';
import { DatabaseError, openDatabase } from '../services/storage/database';
import { DEFAULT_SETTINGS } from '../shared/settings';
import { DEFAULT_MODE_ID } from '../shared/modes';
import { SHORTCUT_NAMES, SHORTCUT_SETTING } from '../shared/shortcut';
import { PROVIDER_IDS } from '../shared/providers';
import { createSettingsRepository } from '../services/storage/settings-repository';

// A Squirrel install/update/uninstall run: shortcuts are made or removed by the module above, which quits the app.
// Nothing below may touch the window, the database or shortcuts in that case.
if (squirrelHandled) {
  onSquirrelEvent(
    process.argv,
    () => {
      // Both kinds of entry: the versioned executable (older installs) and the stable Update.exe.
      const stable = loginItemLaunch(process.execPath, updateExePath(process.execPath));
      app.setLoginItemSettings({ openAtLogin: false, ...loginItemLaunch(process.execPath, null) });
      app.setLoginItemSettings({ openAtLogin: false, ...stable });
    },
    // Squirrel cannot ask, so the choice was stored earlier (Settings > Data). The guard never lets this touch
    // anything but the data folder directly inside %APPDATA%.
    () => deleteUserDataIfChosen(app.getPath('userData'), { appData: process.env.APPDATA ?? app.getPath('appData') }),
  );
}

// Before anything can read them: the AI SDKs honour OPENAI_* and ANTHROPIC_* (address, headers, log level).
removeAiEnvironment(process.env);

// Tests point this at a temporary folder so they never touch real data. Ignored when packaged.
const userDataOverride = resolveUserDataOverride({ isPackaged: app.isPackaged, env: process.env });
if (userDataOverride) app.setPath('userData', userDataOverride);

// A Forge dev server URL exists only under `npm start`. Anything else (packaged, or unpackaged under Playwright)
// loads the built renderer through app://.
const devServerUrl = MAIN_WINDOW_VITE_DEV_SERVER_URL;

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// Only the hidden capture window's web contents may ever get the microphone or system audio, and only while main has
// a capture start pending. Every other window and permission stays denied.
const capturePermissions = createCapturePermissions();
applySecurity(app, capturePermissions);

const allowedOrigin = (devServerUrl && originOf(devServerUrl)) || APP_ORIGIN;

let database: DatabaseSync | null = null;
/** For `before-quit`, which runs outside the start-up function. */
let chatService: ChatService | null = null;
let windows: WindowManager | null = null;
let captureWindow: ReturnType<typeof createCaptureWindow> | null = null;
let transcriptionService: TranscriptionService | null = null;
let sessionManager: SessionManager | null = null;
let detectionService: DetectionService | null = null;
let answerService: AnswerService | null = null;
let notesService: NotesService | null = null;
/** Set once a listening session has been stopped on quit, so the next quit goes through. */
let quitSettled = false;
let tray: TrayHandle | null = null;
/** A second launch can arrive before the window exists; it is shown as soon as it does. */
let showWhenReady = false;

// One running copy only. Taken before the database is opened, so a second copy never touches the data folder.
if (squirrelHandled) {
  // Quitting is in progress.
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (windows?.getWindow()) windows.show();
    else showWhenReady = true;
  });
}

/** Icons live in `assets/`: next to the app archive when packaged, in the project folder otherwise. */
function assetFile(name: string): string {
  return assetPath(
    { isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() },
    name,
  );
}

function startupErrorText(error: unknown): string {
  if (error instanceof DatabaseError && error.code === 'newer_version') {
    return 'Your data was created by a newer version of Sideglass. Update Sideglass to open it. Nothing was changed.';
  }
  return `Sideglass could not open its data.\n\nFolder: ${app.getPath('userData')}\n\nCheck that the folder is writable and that no other copy of Sideglass is running. Nothing was deleted.`;
}

void app.whenReady().then(() => {
  if (squirrelHandled || !app.hasSingleInstanceLock()) return;
  initLog(createLogger({ filePath: path.join(app.getPath('userData'), 'logs', 'sideglass.log') }));
  log.info('app', 'start', {
    version: app.getVersion(),
    build: parseWindowsBuild(os.release()),
    electron: process.versions.electron,
  });
  try {
    database = openDatabase(path.join(app.getPath('userData'), 'sideglass.db'));
    const row = database.prepare('PRAGMA user_version').get() as { user_version: number };
    log.info('db', 'opened', { version: row.user_version });
  } catch (error) {
    log.error('db', error instanceof DatabaseError ? error.code : 'open_failed');
    dialog.showErrorBox('Sideglass cannot start', startupErrorText(error));
    app.exit(1);
    return;
  }
  const settings = createSettingsService(
    // No logger yet: a bad stored value silently falls back to its default.
    createSettingsRepository(database, { now: Date.now, onInvalid: () => undefined }),
  );
  const emit = createEmitter(() => windows?.getWindow()?.webContents);
  // Screen context (issue 18). Images live in this store only: never on disk, in the database or in the log.
  const testScreen: NonNullable<TestHooks['screen']> | null =
    !app.isPackaged && process.env.SIDEGLASS_TEST_HOOKS === '1'
      ? { image: null, uploadFile: null, captureDelayMs: 0 }
      : null;
  const screenService = createScreenService({
    enabled: () => settings.get().screenContext,
    sources: createElectronSources({
      getWindow: () => windows?.getWindow() ?? null,
      hideForCapture: () => windows?.hideForCapture() ?? false,
      restoreAfterCapture: () => windows?.restoreAfterCapture(),
      testScreen: () => testScreen,
    }),
    codec: createNativeCodec(),
    store: createImageStore({ now: Date.now, newId: randomUUID }),
    pickFile: createFilePicker(
      () => windows?.getWindow() ?? null,
      () => testScreen,
    ),
    onPhase: (phase) => emit('screen:state', phase),
    onFailure: (code) => log.warn('screen', code),
  });
  const {
    providerKeys,
    history,
    conversations,
    sessions,
    detection,
    answers: answerRepo,
    modes: modeRepo,
    notes: notesRepo,
    knowledge: knowledgeRepo,
    knowledgeService,
    aiProviders,
    classifier,
    models: modelCatalog,
    chat,
    search,
  } = createServices({
    database,
    userDataPath: app.getPath('userData'),
    isPackaged: app.isPackaged,
    env: process.env,
    safeStorage,
    settings,
    emit,
    knowledgeParse: createKnowledgeParser(path.join(__dirname, 'knowledge-worker.js')),
    onKnowledgeChanged: () => emit('knowledge:changed', undefined),
    takeImage: (imageId, provider) => screenService.take(imageId, provider),
    onProviderFailure: (area, provider, code) => log.warn(area, code, { provider }),
  });
  chatService = chat;
  settings.onChange((next) => emit('settings:changed', next));
  // Opt-in local crash reports (issue 22). One line per crash in `logs/crashes.log`; nothing is sent anywhere.
  const crashReporter = createCrashReporter({
    enabled: () => settings.get().crashReports,
    logger: createCrashLogger(app.getPath('userData')),
    version: app.getVersion(),
    process,
    app,
  });
  crashReporter.install();
  settings.onChange(() => crashReporter.refresh());
  const modelCache = createModelCacheRepository(database);
  const themeService = createThemeService({
    native: nativeTheme,
    theme: () => settings.get().theme,
    onSettingChange: (listener) => void settings.onChange((next, previous) => listener(next.theme, previous.theme)),
    emit: (resolved) => emit('theme:changed', resolved),
  });

  const shortcutActions = {
    toggleWindow: () => windows?.toggle(),
    toggleClickThrough: () => windows?.toggleClickThrough(),
    moveUp: () => windows?.move('up'),
    moveDown: () => windows?.move('down'),
    moveLeft: () => windows?.move('left'),
    moveRight: () => windows?.move('right'),
    scrollUp: () => emit('window:scroll', { direction: 'up' }),
    scrollDown: () => emit('window:scroll', { direction: 'down' }),
    // Only on this key press, and only while the setting is on. The preview opens in the page; nothing is sent yet.
    askScreen: () => {
      if (!settings.get().screenContext) return;
      void screenService
        .captureUnderWindow()
        .then((image) => {
          windows?.show();
          emit('screen:captured', image);
        })
        .catch(() => undefined);
    },
  };
  const shortcuts = createShortcutManager({
    globalShortcut,
    settings,
    actions: shortcutActions,
    onStatus: (status) => {
      for (const [name, one] of Object.entries(status)) {
        if (!one.registered) log.warn('shortcut', 'register_failed', { name });
      }
      emit('shortcut:status', status);
    },
  });
  const selfTestDeps = createSelfTestDeps(() => windows?.getWindow() ?? null);
  const capture = createCaptureProtection({
    settings,
    windowsBuild: parseWindowsBuild(os.release()),
    onStatus: (status) => {
      log.info('capture', 'status', { ok: status.requested === status.active, active: status.active });
      emit('capture:status', status);
    },
    runSelfTest: (protectedOn) => runSelfTest(selfTestDeps, protectedOn),
    now: Date.now,
  });
  const captureWin = createCaptureWindow({
    preloadPath: path.join(__dirname, 'capture-preload.js'),
    pageRoot: CAPTURE_WINDOW_VITE_DEV_SERVER_URL
      ? null
      : path.join(__dirname, `../renderer/${CAPTURE_WINDOW_VITE_NAME}`),
    devUrl: CAPTURE_WINDOW_VITE_DEV_SERVER_URL,
    permissions: capturePermissions,
  });
  captureWindow = captureWin;
  const audio = createAudioCaptureService({
    transport: captureWin,
    onError: (_source, code) => log.warn('audio', code),
  });
  audio.onStatus((status) => emit('audio:status', status));
  const realtimeUrl = resolveRealtimeUrl({ isPackaged: app.isPackaged, env: process.env });
  const transcription = createTranscriptionService({
    audio,
    createProvider: () =>
      createOpenAIRealtimeProvider({
        getKey: () => providerKeys.getKey('openai'),
        url: realtimeUrl,
        allowLocalTest: !app.isPackaged,
      }),
    now: Date.now,
    onSegment: (segment) => {
      emit('transcription:segment', segment);
      sessionManager?.handleSegment(segment);
    },
    onStatus: (status) => emit('transcription:status', status),
    // Code only, never text.
    onFailure: (_source, code) => log.warn('transcription', code),
  });
  transcriptionService = transcription;
  // Question detection (issue 15): off until the user turns it on. Codes only in the log, never transcript text.
  /** The model list of a provider, asked for once per run (the saved list is used after that). It never rejects. */
  const listed = new Map<string, Promise<unknown>>();
  async function detectionModel(refreshList: boolean) {
    const now = settings.get();
    if (now.detectionModel) return { ...now.detectionModel, automatic: false };
    const provider = now.chatTarget?.provider ?? 'openai';
    // The saved list says which small model exists. Settings always refresh it; detection waits for it only once.
    if (refreshList) await modelCatalog.list(provider);
    else {
      if (!listed.has(provider)) listed.set(provider, modelCatalog.list(provider));
      await listed.get(provider);
    }
    return {
      ...defaultDetectionModel(now.chatTarget, (p, m) => modelCatalog.find(p, m) !== null),
      automatic: true,
    };
  }
  // Live answers (issue 16). Codes only in the log: never the question, the transcript or the answer.
  const answersService = createAnswerService({
    repo: answerRepo,
    events: detection,
    segments: (sessionId) => sessions.segments.list(sessionId),
    providers: aiProviders,
    takeImage: (imageId, provider) => screenService.take(imageId, provider),
    mode: () => modeRepo.resolve(settings.get().selectedModeId),
    knowledge: (query) => knowledgeService.retrieve(query),
    settings: () => {
      const now = settings.get();
      return {
        chatTarget: now.chatTarget,
        contextSeconds: now.contextSeconds,
        autoAnswer: now.autoAnswer,
        detectionEnabled: now.detectionEnabled,
      };
    },
    emit: (event) => {
      if (event.type === 'started') emit('answers:started', { response: event.response });
      else if (event.type === 'finished') emit('answers:finished', { response: event.response });
      else
        emit('answers:delta', {
          sessionId: event.sessionId,
          responseId: event.responseId,
          offset: event.offset,
          text: event.text,
        });
    },
    now: Date.now,
    onFailure: (provider, code) => log.warn('answers', code, provider ? { provider } : undefined),
    onEventChanged: (event) => emit('detection:event', event),
  });
  answerService = answersService;
  // Meeting notes (issue 19): the same provider and model as the chat; never an automatic switch. Codes only in the log.
  const notes = createNotesService({
    repo: notesRepo,
    segments: (sessionId) => sessions.segments.list(sessionId),
    providers: aiProviders,
    target: () => settings.get().chatTarget ?? { provider: 'openai', model: DEFAULT_MODELS.openai },
    mode: () => modeRepo.resolve(settings.get().selectedModeId),
    emitState: (state) => emit('notes:state', state),
    emitUpdated: (record) => emit('notes:updated', record),
    onFailure: (provider, code) => log.warn('notes', code, { provider }),
  });
  notesService = notes;
  // Knowledge base (issue 20). PDF and DOCX are parsed in a separate process; text and Markdown here.
  const testKnowledge: NonNullable<TestHooks['knowledge']> | null =
    !app.isPackaged && process.env.SIDEGLASS_TEST_HOOKS === '1' ? { files: null } : null;
  detectionService = createDetectionService({
    repo: detection,
    classifier,
    settings: () => {
      const now = settings.get();
      return { enabled: now.detectionEnabled, types: now.detectionTypes, minConfidence: now.detectionMinConfidence };
    },
    target: () => detectionModel(false),
    now: Date.now,
    emit: (event) => {
      emit('detection:event', event);
      answersService.onDetected(event);
    },
    onFailure: (code) => log.warn('detection', code),
  });
  const sessionsManager = createSessionManager({
    repo: sessions,
    audio,
    transcription,
    settings: () => {
      const now = settings.get();
      return {
        listenMicrophone: now.listenMicrophone,
        listenSystemAudio: now.listenSystemAudio,
        microphoneDeviceId: now.microphoneDeviceId,
      };
    },
    checkKey: async () => {
      await providerKeys.getKey('openai');
    },
    ensureHistoryReady: () => void history.cipher(),
    now: Date.now,
    onFinal: (segment) => detectionService?.handleFinal(segment),
    emitState: (runtime) => {
      emit('sessions:state', runtime);
      if (runtime.session && (runtime.state === 'completed' || runtime.state === 'error')) {
        detectionService?.endSession(runtime.session.id);
      }
      tray?.setListening(runtime.state === 'listening' || runtime.state === 'paused' ? runtime.state : null);
    },
    emitSegment: (segment) => emit('sessions:segment', segment),
    emitPartial: (partial) => emit('sessions:partial', partial),
    // Codes only, never transcript text.
    onFailure: (area, code) => log.warn('sessions', code, { area }),
  });
  sessionManager = sessionsManager;
  const micTest = createMicTest({
    audio,
    isBusy: () => sessionsManager.isActive(),
    deviceId: () => settings.get().microphoneDeviceId,
    emit: (level, active) => emit('audio:level', { level, active }),
  });
  // Retention: sessions that ended too long ago are deleted at start-up and whenever the setting changes.
  const purgeSessions = () => {
    try {
      const removed = purgeExpiredSessions(sessions, settings.get().transcriptRetentionDays, Date.now());
      if (removed > 0) {
        log.info('sessions', 'purged', { count: removed });
        emit('conversations:changed', undefined);
      }
    } catch {
      log.warn('sessions', 'purge_failed');
    }
  };
  purgeSessions();
  settings.onChange((next, previous) => {
    if (next.transcriptRetentionDays !== previous.transcriptRetentionDays) purgeSessions();
  });
  startAudioProbe({ isPackaged: app.isPackaged, env: process.env, audio, getMetrics: () => app.getAppMetrics() });
  windows = createWindowManager({
    settings,
    preloadPath: path.join(__dirname, 'preload.js'),
    iconPath: assetFile(APP_ICON),
    startHidden: process.argv.includes(HIDDEN_ARG),
    // Closing the window hides it; a session that is still listening ends, so nothing listens out of sight.
    onUserClose: () => void sessionsManager.stopIfActive(),
    url: devServerUrl ?? `${APP_ORIGIN}/`,
    emit,
    onCreated: (window) => capture.attach(window),
    // Hiding, losing focus or reloading ends any recording and re-registers the shortcut.
    onLoseFocus: () => shortcuts.setRecording(false),
    onCollapsedChange: (collapsed) => emit('window:collapsed', collapsed),
    onClickThroughChange: (on) => {
      emit('window:click-through', on);
      tray?.refresh();
    },
  });
  const manager = windows;
  // Automatic updates (issue 24): off until the user turns them on. Only a packaged copy installed by Squirrel can
  // update; tests use a fake updater that never touches the network.
  const updateExe = updateExePath(process.execPath);
  const fakeUpdater =
    !app.isPackaged && process.env.SIDEGLASS_TEST_HOOKS === '1'
      ? Object.assign(new EventEmitter(), { calls: [] as string[] })
      : null;
  const updateFeed = resolveUpdateFeed(process.env);
  const updater = createUpdater({
    autoUpdater: fakeUpdater
      ? ({
          setFeedURL: (o: { url: string }) => void fakeUpdater.calls.push(`feed ${o.url}`),
          checkForUpdates: () => void fakeUpdater.calls.push('check'),
          quitAndInstall: () => void fakeUpdater.calls.push('restart'),
          on: (event: string, listener: (...args: unknown[]) => void) => fakeUpdater.on(event, listener),
        } as AutoUpdaterLike)
      : autoUpdater,
    settings,
    supported: fakeUpdater !== null || (app.isPackaged && fs.existsSync(updateExe)),
    feedUrl: updateFeed.url,
    isListening: () => sessionsManager.isActive(),
    now: Date.now,
    timers: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
    },
    onStatus: (status) => emit('update:changed', status),
    onLog: (event) => log.info('update', event),
  });
  updater.start();
  /** After all history was deleted, a finished session is no longer "the last one". */
  const forgetSession = () => {
    const current = sessionsManager.runtime().session;
    if (current) sessionsManager.sessionDeleted(current.id);
  };
  startLoginItem({
    settings,
    api: app,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    updateExe: fs.existsSync(updateExe) ? updateExe : null,
  });

  if (devServerUrl) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [DEV_CSP] } });
    });
  } else {
    const rendererRoot = path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}`);
    protocol.handle(APP_SCHEME, createAppProtocolHandler(rendererRoot));
  }
  registerHandlers(
    ipcMain,
    contract,
    {
      ...createAppHandlers(
        {
          name: app.getName(),
          version: app.getVersion(),
          electronVersion: process.versions.electron,
          osRelease: os.release(),
        },
        (url) => shell.openExternal(url),
      ),
      ...createSettingsHandlers(settings),
      ...createWindowHandlers({
        hide: () => {
          manager.hide();
          void sessionsManager.stopIfActive();
        },
        minimise: () => manager.minimise(),
        isClickThrough: () => manager.isClickThrough(),
        setExpanded: (expanded) => manager.setExpanded(expanded),
        isCollapsed: () => manager.isCollapsed(),
      }),
      ...createShortcutHandlers(shortcuts),
      ...createCaptureHandlers(capture),
      ...createScreenHandlers(screenService),
      ...createCredentialHandlers(
        withHistoryRefresh(providerKeys, history, (state) => emit('history:changed', state)),
        (status) => emit('credentials:changed', status),
      ),
      // The history is cleared only after every running reply is forgotten, so none of them writes into it.
      ...createHistoryHandlers(
        {
          ...history,
          clear: () => {
            chat.abandonAll();
            answersService.abandonAll();
            notes.abandonAll();
            return sessionsManager
              .stopIfActive()
              .then(() => history.clear())
              .then((state) => {
                forgetSession();
                // The key was replaced: the search index of the old one is dropped.
                knowledgeService.invalidate();
                search.drop();
                emit('conversations:changed', undefined);
                emit('knowledge:changed', undefined);
                return state;
              });
          },
        },
        (state) => {
          log.info('history', state.state === 'ready' ? 'ready' : `locked_${state.reason}`);
          knowledgeService.invalidate();
          search.drop();
          emit('history:changed', state);
        },
      ),
      ...createAudioHandlers(audio),
      ...createMicTestHandlers(micTest),
      ...createTranscriptionHandlers(transcription),
      ...createSessionHandlers({
        repo: sessions,
        notes: (sessionId) => notesRepo.get(sessionId),
        onDeleting: (sessionId) => notes.abandon(sessionId),
        onStopped: (runtime) => {
          const id = runtime.session?.id;
          if (!id || !settings.get().summarizeOnStop) return;
          try {
            notes.generate(id);
          } catch (failure) {
            // Nothing to summarise, or the history is locked: the Summarize button says why when the user asks.
            log.warn('notes', failure instanceof AppFailure ? failure.error.code : 'internal');
          }
        },
        manager: sessionsManager,
        beforeStart: () => micTest.stop(),
        ensureReady: () => void history.cipher(),
        chooseFile: async (defaultName, format) => {
          const options = {
            title: 'Export transcript',
            defaultPath: defaultName,
            filters:
              format === 'markdown'
                ? [{ name: 'Markdown', extensions: ['md'] }]
                : [{ name: 'JSON', extensions: ['json'] }],
          };
          const window = manager.getWindow();
          const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
          return result.canceled || !result.filePath ? null : result.filePath;
        },
        writeFile: writeTextFileAtomic,
        onChanged: () => emit('conversations:changed', undefined),
        now: () => new Date(),
      }),
      ...createDetectionHandlers({
        repo: detection,
        ensureReady: () => void history.cipher(),
        model: () => detectionModel(true),
      }),
      ...createNotesHandlers({ service: notes, ensureReady: () => void history.cipher() }),
      ...createDiagnosticsHandlers({
        collect: () =>
          collectDiagnostics({
            app: {
              version: app.getVersion(),
              electron: process.versions.electron,
              windowsBuild: parseWindowsBuild(os.release()),
            },
            database: () => ({
              schemaVersion: (database?.prepare('PRAGMA user_version').get() as { user_version: number }).user_version,
              sizeBytes: fs.statSync(path.join(app.getPath('userData'), 'sideglass.db')).size,
            }),
            history: () => history.current(),
            keys: () => providerKeys.status(),
            modelListAt: (provider) => modelCache.get(provider)?.fetchedAt ?? null,
            audio: () => audio.status(),
            transcription: () => transcription.status(),
            capture: () => capture.getStatus(),
            log: () => readRecentLog(path.join(app.getPath('userData'), 'logs', 'sideglass.log')),
            usage: () => collectUsage(database!, Date.now()),
            crashes: () => readRecentLog(crashLogPath(app.getPath('userData')), 10),
            now: Date.now,
          }),
        writeClipboard: (text) => clipboard.writeText(text),
      }),
      'uninstall:get': () => readUninstallPolicy(app.getPath('userData')),
      'uninstall:set': ({ policy }) => {
        try {
          writeUninstallPolicy(app.getPath('userData'), policy);
        } catch {
          throw new AppFailure('storage_failed', 'The choice could not be saved.', true);
        }
        return policy;
      },
      ...createUpdateHandlers(updater),
      ...createThemeHandlers(themeService),
      ...createSearchHandlers({ index: search, ensureReady: () => void history.cipher() }),
      ...createKnowledgeHandlers({
        service: knowledgeService,
        ensureReady: () => void history.cipher(),
        pickFiles: async () => {
          if (testKnowledge?.files) return testKnowledge.files;
          const options: Electron.OpenDialogOptions = {
            title: 'Add documents',
            properties: ['openFile', 'multiSelections'],
            filters: [{ name: 'Documents', extensions: ['txt', 'md', 'markdown', 'pdf', 'docx'] }],
          };
          const window = manager.getWindow();
          const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
          return result.canceled ? [] : result.filePaths;
        },
      }),
      ...createAnswerHandlers({ service: answersService, ensureReady: () => void history.cipher() }),
      ...createModeHandlers({
        repo: modeRepo,
        onChanged: () => emit('modes:changed', undefined),
        onDeleted: (id) => {
          if (settings.get().selectedModeId === id) settings.update({ selectedModeId: DEFAULT_MODE_ID });
        },
      }),
      ...createModelHandlers(modelCatalog),
      ...createChatHandlers(chat),
      ...createConversationHandlers({
        repo: conversations,
        chat,
        ensureReady: () => void history.cipher(),
        chooseFile: async (defaultName, format) => {
          const options = {
            title: 'Export conversation',
            defaultPath: defaultName,
            filters:
              format === 'markdown'
                ? [{ name: 'Markdown', extensions: ['md'] }]
                : [{ name: 'JSON', extensions: ['json'] }],
          };
          const window = manager.getWindow();
          const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
          return result.canceled || !result.filePath ? null : result.filePath;
        },
        writeFile: writeTextFileAtomic,
        onChanged: () => emit('conversations:changed', undefined),
        now: () => new Date(),
      }),
      'app:clearAllData': async () => {
        await sessionsManager.stopIfActive();
        await transcription.stop();
        await clearAllData({
          chat: {
            abandonAll: () => {
              chat.abandonAll();
              answersService.abandonAll();
              notes.abandonAll();
              screenService.clear();
            },
          },
          history,
          providerKeys,
          resetSettings: () => {
            settings.update({ ...DEFAULT_SETTINGS });
            manager.resetPosition();
            // A default can be held by another of ours until that one has moved back: go round until none changes.
            for (let pass = 0; pass < SHORTCUT_NAMES.length; pass++) {
              let failed = 0;
              for (const name of SHORTCUT_NAMES) {
                try {
                  shortcuts.change(name, DEFAULT_SETTINGS[SHORTCUT_SETTING[name]]);
                } catch {
                  failed++; // Taken by another program: the status line says so.
                }
              }
              if (failed === 0) break;
            }
            try {
              capture.setEnabled(false);
            } catch {
              // The status shows requested and active apart.
            }
          },
          clearModelCache: () => PROVIDER_IDS.forEach((provider) => modelCatalog.invalidate(provider)),
          clearCustomModes: () => void modeRepo.deleteCustom(),
          clearKnowledge: () => {
            knowledgeRepo.deleteAll();
            knowledgeService.invalidate();
            search.drop();
          },
          announce: async () => {
            log.info('data', 'cleared_all');
            const state = history.current();
            if (state) emit('history:changed', state);
            emit('credentials:changed', await providerKeys.status());
            emit('settings:changed', settings.get());
            emit('modes:changed', undefined);
            emit('knowledge:changed', undefined);
            forgetSession();
            emit('conversations:changed', undefined);
          },
        });
        return null;
      },
    },
    // The capture window shares the app origin but is never a caller of these channels.
    (event) =>
      event.sender.id !== captureWin.contentsId() &&
      isTrustedFrame(
        { url: event.senderFrame?.url ?? null, isMainFrame: event.senderFrame?.parent === null },
        allowedOrigin,
      ),
  );
  manager.create();
  shortcuts.start();
  const trayActions = {
    show: () => manager.show(),
    openSettings: () => {
      manager.show();
      emit('window:open-settings', undefined);
    },
    quit: () => app.quit(),
    isClickThrough: () => manager.isClickThrough(),
    setClickThrough: (on: boolean) => manager.setClickThrough(on),
  };
  tray = createTray({ Tray, Menu, icon: nativeImage.createFromPath(assetFile(TRAY_ICON)) }, trayActions);
  installTestHooks(
    { isPackaged: app.isPackaged, env: process.env },
    {
      shortcutActions: shortcutActions,
      trayMenu: () => buildTrayMenuTemplate(trayActions),
      trayTooltip: () => tray?.getTooltip() ?? '',
      seed: (spec) => {
        const none = { provider: null, model: null } as const;
        for (const c of spec.conversations ?? []) {
          const made = conversations.conversations.create({ title: c.title, ...none });
          c.messages.forEach((text, i) =>
            conversations.messages.append(made.id, {
              role: i % 2 === 0 ? 'user' : 'assistant',
              text,
              status: 'complete',
              ...none,
            }),
          );
        }
        for (let n = 0; n < (spec.fillerMessages ?? 0); n++) {
          if (n % 100 === 0) conversations.conversations.create({ title: `Filler ${n / 100}`, ...none });
          const parent = conversations.conversations.list().find((c) => c.title === `Filler ${Math.floor(n / 100)}`);
          if (parent) {
            conversations.messages.append(parent.id, {
              role: 'user',
              text: `filler message ${n} about bulkterm and other words`,
              status: 'complete',
              ...none,
            });
          }
        }
        for (const s of spec.sessions ?? []) {
          const made = sessions.sessions.create({ title: s.title, modeId: null, ...none });
          s.segments.forEach((text, i) =>
            sessions.segments.append(made.id, {
              source: 'microphone',
              speaker: null,
              text,
              startMs: i * 1000,
              endMs: i * 1000 + 900,
            }),
          );
          for (const question of s.answers ?? []) {
            answerRepo.create({
              sessionId: made.id,
              eventId: null,
              parentId: null,
              kind: 'answer',
              question,
              provider: 'openai',
              model: 'test-model',
              promptVersion: 'answer@2',
              modeId: null,
            });
          }
          if (s.notes) {
            notesRepo.save({
              sessionId: made.id,
              notes: { summary: s.notes, topics: [], decisions: [], actionItems: [], openQuestions: [], risks: [] },
              promptVersion: 'summary@1',
              ...none,
            });
          }
          sessions.sessions.setStatus(made.id, 'completed', Date.now());
        }
        const DAY = 24 * 60 * 60 * 1000;
        if ((spec.usage ?? []).length > 0) {
          const made = conversations.conversations.create({ title: 'Usage fixture', ...none });
          for (const u of spec.usage ?? []) {
            const row = conversations.messages.append(made.id, {
              role: 'assistant',
              text: 'ok',
              status: 'complete',
              provider: u.provider,
              model: u.model,
            });
            database!
              .prepare(
                'UPDATE messages SET first_token_ms = ?, total_ms = ?, input_tokens = ?, output_tokens = ?, created_at = ? WHERE id = ?',
              )
              .run(
                u.firstTokenMs,
                u.firstTokenMs * 3,
                u.inputTokens,
                u.outputTokens,
                Date.now() - u.daysAgo * DAY,
                row.id,
              );
          }
        }
        for (const u of spec.usageSessions ?? []) {
          const made = sessions.sessions.create({ title: 'Usage session', modeId: null, ...none });
          const started = Date.now() - u.daysAgo * DAY;
          database!
            .prepare(
              "UPDATE sessions SET status = 'completed', started_at = ?, ended_at = ?, transcription_p95_ms = ?, transcription_p50_ms = ?, transcription_samples = 10 WHERE id = ?",
            )
            .run(started, started + u.minutes * 60_000, u.p95Ms, Math.round(u.p95Ms / 2), made.id);
        }
        emit('conversations:changed', undefined);
      },
      setSystemTheme: (dark) => themeService.setSystemOverride(dark),
      ...(testScreen ? { screen: testScreen } : {}),
      ...(testKnowledge ? { knowledge: testKnowledge } : {}),
      ...(fakeUpdater ? { update: fakeUpdater } : {}),
    },
  );
  if (showWhenReady) manager.show();
  app.on('will-quit', () => shortcuts.stop());
});

// Replies still running are saved as `stopped` before the database closes; nothing is written after this.
app.on('before-quit', (event) => {
  windows?.markQuitting();
  // A listening session is stopped and saved first; the quit then starts again and goes through.
  if (!quitSettled && sessionManager?.isActive()) {
    event.preventDefault();
    // A capture that will not stop must not keep the app from quitting: after 5 s it quits anyway.
    const giveUp = new Promise<void>((resolve) => setTimeout(resolve, 5000).unref());
    void Promise.race([sessionManager.stopIfActive(), giveUp]).finally(() => {
      quitSettled = true;
      app.quit();
    });
    return;
  }
  captureWindow?.destroy();
  chatService?.shutdown();
  answerService?.shutdown();
  notesService?.abandonAll();
  void transcriptionService?.stop();
});

app.on('will-quit', () => {
  log.info('app', 'quit');
  tray?.destroy();
  tray = null;
  try {
    database?.close();
  } catch {
    // Already closed.
  }
  database = null;
  chatService = null;
  answerService = null;
  notesService = null;
  captureWindow = null;
  transcriptionService = null;
  sessionManager = null;
});

// Closing the window only hides it; the tray keeps the app alive. Quit is in the tray menu.
