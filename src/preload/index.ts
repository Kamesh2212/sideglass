// Sandboxed preload: bundled to one CommonJS file, so it may import only `electron` at runtime.
// Everything from `shared` is imported as a type.
import { contextBridge, ipcRenderer } from 'electron';
import type { Result } from '../shared/errors';
import type { Channel, EventName, EventPayload, RequestOf, ResponseOf, SideglassApi } from '../shared/ipc';

async function invoke<C extends Channel>(channel: C, request: RequestOf<C>): Promise<Result<ResponseOf<C>>> {
  try {
    return (await ipcRenderer.invoke(channel, request)) as Result<ResponseOf<C>>;
  } catch {
    return { ok: false, error: { code: 'internal', message: 'Something went wrong.', retryable: false } };
  }
}

function subscribe<N extends EventName>(name: N, listener: (payload: EventPayload<N>) => void): () => void {
  // The Electron event object is dropped here; the page only sees the payload.
  const wrapped = (_event: unknown, payload: EventPayload<N>) => listener(payload);
  ipcRenderer.on(name, wrapped);
  return () => void ipcRenderer.removeListener(name, wrapped);
}

const api: SideglassApi = {
  app: {
    info: () => invoke('app:info', undefined),
    openExternal: (url) => invoke('app:openExternal', { url }),
    clearAllData: () => invoke('app:clearAllData', undefined),
  },
  settings: {
    get: () => invoke('settings:get', undefined),
    update: (patch) => invoke('settings:update', patch),
    onChanged: (listener) => subscribe('settings:changed', listener),
  },
  window: {
    hide: () => invoke('window:hide', undefined),
    minimise: () => invoke('window:minimise', undefined),
    setExpanded: (expanded) => invoke('window:set-expanded', { expanded }),
    getCollapsed: () => invoke('window:get-collapsed', undefined),
    onCollapsed: (listener) => subscribe('window:collapsed', listener),
    getClickThrough: () => invoke('window:get-click-through', undefined),
    onClickThrough: (listener) => subscribe('window:click-through', listener),
    onShown: (listener) => subscribe('window:shown', () => listener()),
    onOpenSettings: (listener) => subscribe('window:open-settings', () => listener()),
    onScroll: (listener) => subscribe('window:scroll', listener),
  },
  shortcut: {
    getStatus: () => invoke('shortcut:get-status', undefined),
    change: (name, accelerator) => invoke('shortcut:change', { name, accelerator }),
    setRecording: (active) => invoke('shortcut:set-recording', { active }),
    onStatus: (listener) => subscribe('shortcut:status', listener),
  },
  capture: {
    getStatus: () => invoke('capture:get-status', undefined),
    setEnabled: (enabled) => invoke('capture:set-enabled', { enabled }),
    selfTest: () => invoke('capture:self-test', undefined),
    onStatus: (listener) => subscribe('capture:status', listener),
  },
  credentials: {
    status: () => invoke('credentials:status', undefined),
    set: (provider, key) => invoke('credentials:set', { provider, key }),
    delete: (provider) => invoke('credentials:delete', { provider }),
    reset: () => invoke('credentials:reset', undefined),
    onChanged: (listener) => subscribe('credentials:changed', listener),
  },
  history: {
    status: () => invoke('history:status', undefined),
    clear: () => invoke('history:clear', undefined),
    onChanged: (listener) => subscribe('history:changed', listener),
  },
  models: {
    list: (provider, refresh) => invoke('models:list', { provider, ...(refresh === undefined ? {} : { refresh }) }),
  },
  chat: {
    send: (request) => invoke('chat:send', request),
    stop: (conversationId) => invoke('chat:stop', { conversationId }),
    retry: (request) => invoke('chat:retry', request),
    onEvent: (listener) => subscribe('chat:event', listener),
  },
  conversations: {
    get: (id) => invoke('conversations:get', { id }),
    latest: () => invoke('conversations:latest', undefined),
    list: () => invoke('conversations:list', undefined),
    rename: (id, title) => invoke('conversations:rename', { id, title }),
    delete: (id) => invoke('conversations:delete', { id }),
    export: (id, format) => invoke('conversations:export', { id, format }),
    onChanged: (listener) => subscribe('conversations:changed', () => listener()),
  },
  audio: {
    listMicrophones: () => invoke('audio:listMicrophones', undefined),
    start: (source, deviceId) => invoke('audio:start', { source, ...(deviceId === undefined ? {} : { deviceId }) }),
    stop: (source) => invoke('audio:stop', { source }),
    status: () => invoke('audio:status', undefined),
    onStatus: (listener) => subscribe('audio:status', listener),
    testLevel: (active) => invoke('audio:testLevel', { active }),
    onLevel: (listener) => subscribe('audio:level', listener),
  },
  transcription: {
    start: (sessionId) => invoke('transcription:start', { sessionId }),
    stop: () => invoke('transcription:stop', undefined),
    status: () => invoke('transcription:status', undefined),
    onSegment: (listener) => subscribe('transcription:segment', listener),
    onStatus: (listener) => subscribe('transcription:status', listener),
  },
  sessions: {
    start: () => invoke('sessions:start', undefined),
    pause: () => invoke('sessions:pause', undefined),
    resume: () => invoke('sessions:resume', undefined),
    stop: () => invoke('sessions:stop', undefined),
    active: () => invoke('sessions:active', undefined),
    list: () => invoke('sessions:list', undefined),
    get: (id) => invoke('sessions:get', { id }),
    rename: (id, title) => invoke('sessions:rename', { id, title }),
    delete: (id) => invoke('sessions:delete', { id }),
    export: (id, format) => invoke('sessions:export', { id, format }),
    onState: (listener) => subscribe('sessions:state', listener),
    onSegment: (listener) => subscribe('sessions:segment', listener),
    onPartial: (listener) => subscribe('sessions:partial', listener),
  },
  detection: {
    list: (sessionId) => invoke('detection:list', { sessionId }),
    dismiss: (id) => invoke('detection:dismiss', { id }),
    model: () => invoke('detection:model', undefined),
    onEvent: (listener) => subscribe('detection:event', listener),
  },
  notes: {
    generate: (sessionId) => invoke('notes:generate', { sessionId }),
    draft: (sessionId) => invoke('notes:draft', { sessionId }),
    stop: (sessionId) => invoke('notes:stop', { sessionId }),
    get: (sessionId) => invoke('notes:get', { sessionId }),
    update: (request) => invoke('notes:update', request),
    onState: (listener) => subscribe('notes:state', listener),
    onUpdated: (listener) => subscribe('notes:updated', listener),
  },
  diagnostics: {
    get: () => invoke('diagnostics:get', undefined),
    copy: () => invoke('diagnostics:copy', undefined),
  },
  uninstall: {
    get: () => invoke('uninstall:get', undefined),
    set: (policy) => invoke('uninstall:set', { policy }),
  },
  update: {
    status: () => invoke('update:status', undefined),
    check: () => invoke('update:check', undefined),
    restart: () => invoke('update:restart', undefined),
    onChanged: (listener) => subscribe('update:changed', listener),
  },
  theme: {
    get: () => invoke('theme:get', undefined),
    onChanged: (listener) => subscribe('theme:changed', listener),
  },
  search: {
    query: (request) => invoke('search:query', request),
  },
  knowledge: {
    add: () => invoke('knowledge:add', undefined),
    addNote: (request) => invoke('knowledge:addNote', request),
    updateNote: (request) => invoke('knowledge:updateNote', request),
    list: () => invoke('knowledge:list', undefined),
    rename: (id, title) => invoke('knowledge:rename', { id, title }),
    delete: (id) => invoke('knowledge:delete', { id }),
    preview: (id) => invoke('knowledge:preview', { id }),
    onChanged: (listener) => subscribe('knowledge:changed', () => listener()),
  },
  answers: {
    start: (request) => invoke('answers:start', request),
    refine: (request) => invoke('answers:refine', request),
    stop: (sessionId) => invoke('answers:stop', { sessionId }),
    list: (sessionId) => invoke('answers:list', { sessionId }),
    onStarted: (listener) => subscribe('answers:started', (event) => listener(event.response)),
    onDelta: (listener) => subscribe('answers:delta', listener),
    onFinished: (listener) => subscribe('answers:finished', (event) => listener(event.response)),
  },
  modes: {
    list: () => invoke('modes:list', undefined),
    create: (input) => invoke('modes:create', input),
    update: (request) => invoke('modes:update', request),
    setKnowledge: (id, useKnowledge) => invoke('modes:setKnowledge', { id, useKnowledge }),
    delete: (id) => invoke('modes:delete', { id }),
    duplicate: (id) => invoke('modes:duplicate', { id }),
    onChanged: (listener) => subscribe('modes:changed', () => listener()),
  },
  screen: {
    listSources: () => invoke('screen:listSources', undefined),
    capture: (sourceId) => invoke('screen:capture', { sourceId }),
    upload: () => invoke('screen:upload', undefined),
    discard: (imageId) => invoke('screen:discard', { imageId }),
    onState: (listener) => subscribe('screen:state', listener),
    onCaptured: (listener) => subscribe('screen:captured', listener),
  },
};

contextBridge.exposeInMainWorld('sideglass', api);
