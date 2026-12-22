import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createAnthropicProvider } from '../services/ai/anthropic-provider';
import { resolveEndpoints } from '../services/ai/endpoints';
import { createModelCatalog, type ModelCatalog } from '../services/ai/model-catalog';
import { createOpenAIProvider } from '../services/ai/openai-provider';
import type { AIImage, AIProvider } from '../services/ai/types';
import { createAnswerRepository, type AnswerRepository } from '../services/storage/answer-repository';
import { createKnowledgeService, type KnowledgeService } from '../services/knowledge/knowledge-service';
import type { ParseBytes } from '../services/knowledge/parser-host';
import { createSearchIndex, type SearchIndex } from '../services/search/search-index';
import { watchWrites } from '../services/search/watch';
import { createChatService, type ChatService } from '../services/chat/chat-service';
import { createClassifier, type Classifier } from '../services/detection/classifier';
import { createCredentialStore } from '../services/credentials/credential-store';
import { createConversationRepository, type ConversationRepository } from '../services/storage/conversation-repository';
import { createDetectionRepository, type DetectionRepository } from '../services/storage/detection-repository';
import { createHistoryKey, type HistoryKey } from '../services/storage/history-key';
import { createKnowledgeRepository, type KnowledgeRepository } from '../services/storage/knowledge-repository';
import { createNotesRepository, type NotesRepository } from '../services/storage/notes-repository';
import { createModeRepository, type ModeRepository } from '../services/storage/mode-repository';
import { createModelCacheRepository } from '../services/storage/model-cache-repository';
import { createSessionRepository, type SessionRepository } from '../services/storage/session-repository';
import type { ChatEvent } from '../shared/chat';
import type { ProviderId } from '../shared/providers';
import { createProviderKeys, type ProviderKeys } from './provider-keys';
import { createSafeStorageCipher } from './safe-storage-cipher';
import type { SettingsService } from './settings-service';

export interface ServicesOptions {
  database: DatabaseSync;
  userDataPath: string;
  isPackaged: boolean;
  env: Record<string, string | undefined>;
  safeStorage: Parameters<typeof createSafeStorageCipher>[0];
  settings: SettingsService;
  emit: (name: 'chat:event', payload: ChatEvent) => void;
  /** Issue 20: parses PDF and DOCX files in the parser process. */
  knowledgeParse: ParseBytes;
  /** Issue 20: a knowledge item was added, changed or deleted. */
  onKnowledgeChanged: () => void;
  /** Issue 18: the image of an id, for one request. */
  takeImage?: (imageId: string, provider: ProviderId) => AIImage;
  /** Provider failures, as codes only. */
  onProviderFailure?: (area: 'chat' | 'models' | 'detection' | 'answers', provider: ProviderId, code: string) => void;
}

export interface Services {
  /** `getKey` is for the AI code in this process; no handler may expose it. */
  providerKeys: ProviderKeys;
  history: HistoryKey;
  conversations: ConversationRepository;
  sessions: SessionRepository;
  detection: DetectionRepository;
  answers: AnswerRepository;
  modes: ModeRepository;
  notes: NotesRepository;
  knowledge: KnowledgeRepository;
  knowledgeService: KnowledgeService;
  /** The stream and complete calls of both providers, on the same keys as the chat. */
  aiProviders: Record<ProviderId, AIProvider>;
  /** Stage B of question detection, on the same providers and keys as the chat. */
  classifier: Classifier;
  models: ModelCatalog;
  chat: ChatService;
  /** Issue 21: the in-memory search index; dropped on lock and clear. */
  search: SearchIndex;
}

/** Creates the credential, history, AI and chat services, in the order they need each other. */
export function createServices(options: ServicesOptions): Services {
  const { database, settings } = options;
  // Filled in below; a key saved before then (impossible: no handler exists yet) would have nothing to clear.
  let models: ModelCatalog | null = null;
  const credentialStore = createCredentialStore({
    filePath: path.join(options.userDataPath, 'credentials.json'),
    cipher: createSafeStorageCipher(options.safeStorage),
    now: Date.now,
  });
  const providerKeys = createProviderKeys(credentialStore, {
    onKeyChanged: (provider) => models?.invalidate(provider),
  });
  // Declared first: the history key re-encrypts the knowledge base when the history is cleared.
  let historyRef: HistoryKey | null = null;
  // Filled in below, once the repositories exist; a write cannot happen before then.
  let searchRef: SearchIndex | null = null;
  const knowledge = watchWrites(
    createKnowledgeRepository({
      db: database,
      cipher: () => {
        if (!historyRef) throw new Error('The history key is not ready.');
        return historyRef.cipher();
      },
      now: Date.now,
      newId: randomUUID,
    }),
    () => searchRef?.markDirty('knowledge'),
  );
  const history = createHistoryKey({ store: credentialStore, db: database, knowledge });
  historyRef = history;
  const conversations = watchWrites(
    createConversationRepository({
      db: database,
      cipher: () => history.cipher(),
      now: Date.now,
      newId: randomUUID,
    }),
    () => searchRef?.markDirty('conversations'),
  );
  const sessions = watchWrites(
    createSessionRepository({
      db: database,
      cipher: () => history.cipher(),
      now: Date.now,
      newId: randomUUID,
    }),
    () => searchRef?.markDirty('sessions'),
  );
  const detection = createDetectionRepository({
    db: database,
    cipher: () => history.cipher(),
    now: Date.now,
    newId: randomUUID,
  });
  const answers = watchWrites(
    createAnswerRepository({
      db: database,
      cipher: () => history.cipher(),
      now: Date.now,
      newId: randomUUID,
    }),
    () => searchRef?.markDirty('sessions'),
  );
  const notes = watchWrites(
    createNotesRepository({ db: database, cipher: () => history.cipher(), now: Date.now }),
    () => searchRef?.markDirty('sessions'),
  );
  const modes = createModeRepository({ db: database, now: Date.now, newId: randomUUID });
  try {
    answers.failInterrupted(); // a suggested answer left streaming by a crash or a power cut
    conversations.failInterrupted(); // needs no key, so it also runs while the history is locked
    sessions.recoverOpen(); // a session left open by a crash or a power cut is closed at its last segment
  } catch {
    // Not fatal: the rows stay as they are and are fixed at the next start.
  }
  // Start-up does not wait for this: `history:status` awaits it.
  // `open()` never rejects, and its database errors (also after quitting) are caught inside it.
  void history.open();
  const endpoints = resolveEndpoints({ isPackaged: options.isPackaged, env: options.env });
  const aiProviders = {
    openai: createOpenAIProvider({ getKey: () => providerKeys.getKey('openai'), endpoint: endpoints.openai }),
    anthropic: createAnthropicProvider({
      getKey: () => providerKeys.getKey('anthropic'),
      endpoint: endpoints.anthropic,
    }),
  };
  const catalog = createModelCatalog({
    providers: aiProviders,
    cache: createModelCacheRepository(database),
    now: Date.now,
    onFailure: (provider, code) => options.onProviderFailure?.('models', provider, code),
  });
  models = catalog;
  const knowledgeService = createKnowledgeService({
    repo: knowledge,
    parse: options.knowledgeParse,
    onChanged: options.onKnowledgeChanged,
  });
  const chat = createChatService({
    repository: conversations,
    providers: aiProviders,
    limitsOf: (provider, model) => catalog.find(provider, model),
    settings,
    mode: () => modes.resolve(settings.get().selectedModeId),
    knowledge: (query) => knowledgeService.retrieve(query),
    ...(options.takeImage ? { takeImage: options.takeImage } : {}),
    emit: options.emit,
    now: Date.now,
    onFailure: (provider, code) => options.onProviderFailure?.('chat', provider, code),
  });
  const search = createSearchIndex({
    sources: { conversations, sessions, answers, notes, knowledge },
  });
  searchRef = search;
  const classifier = createClassifier({
    providers: aiProviders,
    onFailure: (code) => options.onProviderFailure?.('detection', 'openai', code),
  });
  return {
    providerKeys,
    history,
    conversations,
    sessions,
    detection,
    answers,
    modes,
    notes,
    knowledge,
    knowledgeService,
    aiProviders,
    classifier,
    models: catalog,
    chat,
    search,
  };
}
