import type { Handlers } from '../../shared/ipc';
import type { ChatService } from '../../services/chat/chat-service';

type ChatChannels = 'chat:send' | 'chat:stop' | 'chat:retry' | 'conversations:get' | 'conversations:latest';

/** Thin: the service validates and stores; failures leave as `AppFailure` and `register.ts` turns them into results. */
export function createChatHandlers(chat: ChatService): Pick<Handlers, ChatChannels> {
  return {
    'chat:send': (request) => chat.send(request),
    'chat:stop': ({ conversationId }) => chat.stop(conversationId),
    'chat:retry': (request) => chat.retry(request),
    'conversations:get': ({ id }) => chat.get(id),
    'conversations:latest': () => chat.latest(),
  };
}
