import type { Handlers } from '../../src/shared/ipc';
import { IDLE_RUNTIME } from '../../src/shared/sessions';
import { SHORTCUT_NAMES, type ShortcutName } from '../../src/shared/shortcut';

const captureStatus = { requested: false, active: false, support: 'excluded', lastSelfTest: null } as const;

const shortcutStatuses = Object.fromEntries(
  SHORTCUT_NAMES.map((name) => [name, { accelerator: 'Control+Space', registered: true }]),
) as Record<ShortcutName, { accelerator: string; registered: boolean }>;

const idleSource = { state: 'idle', error: null, droppedFrames: 0, framesReceived: 0 } as const;
const idleStream = { state: 'idle', error: null, droppedFrames: 0 } as const;
const transcriptionStatus = { active: false, sessionId: null, microphone: idleStream, system: idleStream } as const;
const audioStatus = { microphone: idleSource, system: idleSource } as const;

const credentialsStatus = {
  storage: 'ok',
  providers: { openai: { state: 'missing', last4: null }, anthropic: { state: 'missing', last4: null } },
} as const;

/** Handlers for channels a test does not care about. */
export const otherHandlerStubs: Pick<
  Handlers,
  | 'app:openExternal'
  | 'window:hide'
  | 'window:minimise'
  | 'window:get-click-through'
  | 'window:set-expanded'
  | 'window:get-collapsed'
  | 'shortcut:get-status'
  | 'shortcut:change'
  | 'shortcut:set-recording'
  | 'capture:get-status'
  | 'capture:set-enabled'
  | 'capture:self-test'
  | 'credentials:status'
  | 'credentials:set'
  | 'credentials:delete'
  | 'credentials:reset'
  | 'models:list'
  | 'history:status'
  | 'history:clear'
  | 'chat:send'
  | 'chat:stop'
  | 'chat:retry'
  | 'conversations:get'
  | 'conversations:latest'
  | 'conversations:list'
  | 'conversations:rename'
  | 'conversations:delete'
  | 'conversations:export'
  | 'app:clearAllData'
  | 'audio:listMicrophones'
  | 'audio:start'
  | 'audio:stop'
  | 'audio:status'
  | 'audio:testLevel'
  | 'transcription:start'
  | 'transcription:stop'
  | 'transcription:status'
  | 'sessions:start'
  | 'sessions:pause'
  | 'sessions:resume'
  | 'sessions:stop'
  | 'sessions:active'
  | 'sessions:list'
  | 'sessions:get'
  | 'sessions:rename'
  | 'sessions:delete'
  | 'sessions:export'
  | 'detection:list'
  | 'detection:dismiss'
  | 'detection:model'
  | 'answers:start'
  | 'answers:refine'
  | 'answers:stop'
  | 'answers:list'
  | 'notes:generate'
  | 'notes:draft'
  | 'notes:stop'
  | 'notes:get'
  | 'notes:update'
  | 'knowledge:add'
  | 'knowledge:addNote'
  | 'knowledge:updateNote'
  | 'knowledge:list'
  | 'knowledge:rename'
  | 'knowledge:delete'
  | 'knowledge:preview'
  | 'search:query'
  | 'theme:get'
  | 'uninstall:get'
  | 'update:status'
  | 'update:check'
  | 'update:restart'
  | 'uninstall:set'
  | 'diagnostics:get'
  | 'diagnostics:copy'
  | 'modes:list'
  | 'modes:create'
  | 'modes:update'
  | 'modes:setKnowledge'
  | 'modes:delete'
  | 'modes:duplicate'
  | 'screen:listSources'
  | 'screen:capture'
  | 'screen:upload'
  | 'screen:discard'
> = {
  'app:openExternal': () => undefined,
  'window:hide': () => undefined,
  'window:minimise': () => undefined,
  'window:get-click-through': () => false,
  'window:set-expanded': () => undefined,
  'window:get-collapsed': () => false,
  'shortcut:get-status': () => shortcutStatuses,
  'shortcut:change': () => shortcutStatuses,
  'shortcut:set-recording': () => undefined,
  'capture:get-status': () => captureStatus,
  'capture:set-enabled': () => captureStatus,
  'capture:self-test': () => captureStatus,
  'credentials:status': () => credentialsStatus,
  'credentials:set': () => credentialsStatus,
  'credentials:delete': () => credentialsStatus,
  'credentials:reset': () => credentialsStatus,
  'history:status': () => ({ state: 'ready' }),
  'history:clear': () => ({ state: 'ready' }),
  'chat:send': () => {
    throw new Error('not used in this test');
  },
  'chat:stop': () => null,
  'chat:retry': () => {
    throw new Error('not used in this test');
  },
  'conversations:get': () => {
    throw new Error('not used in this test');
  },
  'conversations:latest': () => null,
  'conversations:list': () => [],
  'conversations:rename': () => {
    throw new Error('not used in this test');
  },
  'conversations:delete': () => null,
  'conversations:export': () => ({ saved: false, path: null }),
  'app:clearAllData': () => null,
  'audio:listMicrophones': () => [],
  'audio:start': () => audioStatus,
  'audio:stop': () => audioStatus,
  'audio:status': () => audioStatus,
  'audio:testLevel': () => undefined,
  'transcription:start': () => transcriptionStatus,
  'transcription:stop': () => transcriptionStatus,
  'transcription:status': () => transcriptionStatus,
  'sessions:start': () => IDLE_RUNTIME,
  'sessions:pause': () => IDLE_RUNTIME,
  'sessions:resume': () => IDLE_RUNTIME,
  'sessions:stop': () => IDLE_RUNTIME,
  'sessions:active': () => IDLE_RUNTIME,
  'sessions:list': () => [],
  'sessions:get': () => {
    throw new Error('not used in this test');
  },
  'sessions:rename': () => {
    throw new Error('not used in this test');
  },
  'sessions:delete': () => null,
  'sessions:export': () => ({ saved: false, path: null }),
  'detection:list': () => [],
  'detection:dismiss': () => {
    throw new Error('not used in this test');
  },
  'detection:model': () => ({ provider: 'openai', model: 'm', automatic: true }),
  'answers:start': () => {
    throw new Error('not used in this test');
  },
  'answers:refine': () => {
    throw new Error('not used in this test');
  },
  'answers:stop': () => null,
  'answers:list': () => [],
  'knowledge:add': () => ({ items: [] }),
  'knowledge:addNote': () => {
    throw new Error('not used in this test');
  },
  'knowledge:updateNote': () => {
    throw new Error('not used in this test');
  },
  'knowledge:list': () => [],
  'knowledge:rename': () => {
    throw new Error('not used in this test');
  },
  'knowledge:delete': () => null,
  'knowledge:preview': () => ({ preview: '', note: null }),
  'search:query': () => [],
  'theme:get': () => 'light',
  'uninstall:get': () => 'keep',
  'update:status': () => ({ enabled: false, supported: false, phase: 'idle', lastCheck: null, result: null }),
  'update:check': () => ({ enabled: false, supported: false, phase: 'idle', lastCheck: null, result: null }),
  'update:restart': () => undefined,
  'uninstall:set': ({ policy }) => policy,
  'diagnostics:get': () => {
    throw new Error('not used in this test');
  },
  'diagnostics:copy': () => ({ text: '' }),
  'notes:generate': () => {
    throw new Error('not used in this test');
  },
  'notes:draft': () => {
    throw new Error('not used in this test');
  },
  'notes:stop': () => {
    throw new Error('not used in this test');
  },
  'notes:get': () => null,
  'notes:update': () => {
    throw new Error('not used in this test');
  },
  'modes:list': () => [],
  'modes:create': () => {
    throw new Error('not used in this test');
  },
  'modes:update': () => {
    throw new Error('not used in this test');
  },
  'modes:setKnowledge': () => {
    throw new Error('not used in this test');
  },
  'modes:delete': () => null,
  'modes:duplicate': () => {
    throw new Error('not used in this test');
  },
  'models:list': ({ provider }) => ({
    provider,
    models: [],
    defaultModel: '',
    source: 'default',
    fetchedAt: null,
    error: null,
  }),
  'screen:listSources': () => [],
  'screen:capture': () => {
    throw new Error('not used in this test');
  },
  'screen:upload': () => null,
  'screen:discard': () => null,
};
