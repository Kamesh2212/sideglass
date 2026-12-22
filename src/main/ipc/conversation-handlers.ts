import { AppFailure } from '../../shared/errors';
import { EXPORT_EXTENSION, formatExport, safeFileName } from '../../services/chat/export';
import type { ChatService } from '../../services/chat/chat-service';
import type { ConversationRepository } from '../../services/storage/conversation-repository';
import type { ExportFormat } from '../../shared/conversations';
import type { Handlers } from '../../shared/ipc';

type ConversationChannels =
  'chat:send' | 'conversations:list' | 'conversations:rename' | 'conversations:delete' | 'conversations:export';

export interface ConversationHandlerDeps {
  repo: Pick<ConversationRepository, 'conversations'>;
  chat: Pick<ChatService, 'send' | 'abandon' | 'get'>;
  /** Throws `AppFailure('history_locked')` while the history cannot be read. */
  ensureReady: () => void;
  /** Resolves with the chosen path, or null when the user cancelled. */
  chooseFile: (defaultName: string, format: ExportFormat) => Promise<string | null>;
  writeFile: (path: string, text: string) => Promise<void>;
  onChanged: () => void;
  now: () => Date;
}

/** `chat:send` is wrapped only to announce a conversation that it created. */
export function createConversationHandlers(deps: ConversationHandlerDeps): Pick<Handlers, ConversationChannels> {
  const { repo, chat } = deps;
  return {
    'chat:send': (request) => {
      const started = chat.send(request);
      if (request.conversationId === null) deps.onChanged();
      return started;
    },
    'conversations:list': () => {
      deps.ensureReady();
      return repo.conversations.list();
    },
    'conversations:rename': ({ id, title }) => {
      deps.ensureReady();
      const renamed = repo.conversations.rename(id, title);
      deps.onChanged();
      return renamed;
    },
    'conversations:delete': ({ id }) => {
      deps.ensureReady();
      repo.conversations.get(id); // not_found before anything is stopped
      // The running reply is forgotten first, so it cannot write into the conversation that is being deleted.
      chat.abandon(id);
      repo.conversations.delete(id);
      deps.onChanged();
      return null;
    },
    'conversations:export': async ({ id, format }) => {
      deps.ensureReady();
      const { conversation, messages } = chat.get(id);
      const chosen = await deps.chooseFile(`${safeFileName(conversation.title)}.${EXPORT_EXTENSION[format]}`, format);
      if (chosen === null) return { saved: false, path: null };
      try {
        await deps.writeFile(chosen, formatExport(format, conversation, messages, deps.now()));
      } catch {
        throw new AppFailure('storage_failed', 'The file could not be saved. Check the folder and try again.', true);
      }
      return { saved: true, path: chosen };
    },
  };
}
