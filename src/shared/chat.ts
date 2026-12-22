import { z } from 'zod';
import { ConversationSchema, MessageSchema } from './conversations';
import type { ErrorCode } from './errors';
import { ProviderIdSchema, type ProviderId } from './providers';
import { ImageIdSchema } from './screen';

export const MAX_CHAT_TEXT_LENGTH = 200_000;
export const MAX_ID_LENGTH = 64;
export const MAX_MODEL_ID_LENGTH = 200;

/** What the user can do about a stored error. `none` means nothing useful: the text says it all. */
export type ErrorAction = 'retry' | 'settings' | 'model' | 'new_chat' | 'none';

const ACTIONS: Partial<Record<ErrorCode, ErrorAction>> = {
  rate_limited: 'retry',
  overloaded: 'retry',
  timeout: 'retry',
  network: 'retry',
  interrupted: 'retry',
  storage_failed: 'retry',
  unknown: 'retry',
  missing_key: 'settings',
  invalid_key: 'settings',
  access_denied: 'settings',
  quota: 'settings',
  model_unavailable: 'model',
  context_too_long: 'new_chat',
};

export function errorAction(code: ErrorCode): ErrorAction {
  return ACTIONS[code] ?? 'none';
}

const PROVIDER_SHORT_NAME: Record<ProviderId, string> = { openai: 'OpenAI', anthropic: 'Anthropic' };

/**
 * The user text for an error code. Fixed per code: it never contains a provider's own message, a request body, a
 * header or a key. After a restart only the code (and the message's provider) is known, so this works from those.
 */
export function errorText(code: ErrorCode, provider: ProviderId | null): string {
  const name = provider ? PROVIDER_SHORT_NAME[provider] : 'the AI provider';
  const Name = provider ? name : 'The AI provider';
  switch (code) {
    case 'invalid_key':
      return `${Name} did not accept the API key. Check the key in Settings.`;
    case 'missing_key':
      return `There is no API key for ${name} yet. Add one in Settings.`;
    case 'access_denied':
      return `Your ${provider ? name : 'AI provider'} key does not have access to this. Check the key's permissions with ${name}.`;
    case 'model_unavailable':
      return `${Name} does not offer this model to your account. Choose another model.`;
    case 'quota':
      return `Your ${provider ? name : 'AI provider'} account is out of credit or has reached its spending limit. Check your billing with ${name}.`;
    case 'rate_limited':
      return `${Name} is limiting requests right now. Wait a moment and try again.`;
    case 'context_too_long':
      return 'The conversation is too long for this model. Start a new conversation or choose a model that takes more text.';
    case 'overloaded':
      return `${Name} is busy or having problems. Try again in a moment.`;
    case 'timeout':
      return `${Name} took too long to answer. Try again.`;
    case 'network':
      return `Could not reach ${name}. Check your internet connection and try again.`;
    case 'cancelled':
      return 'Stopped.';
    case 'busy':
      return 'This conversation is already waiting for a reply.';
    case 'interrupted':
      return 'The reply was interrupted because Sideglass closed. Try again.';
    case 'storage_failed':
      return 'The reply could not be saved. Try again.';
    case 'history_locked':
      return 'Saved conversations are locked. Open Settings to unlock or clear the history.';
    case 'not_found':
      return 'That conversation or message does not exist.';
    case 'invalid_request':
      return 'The request is not valid.';
    case 'screen_context_off':
      return 'Screen context is turned off. Turn it on in Settings to use screenshots and images.';
    case 'image_invalid':
      return 'That image cannot be used. Use a PNG or JPEG of at most 10 MB.';
    case 'image_not_available':
      return 'The image is no longer available. Attach it again.';
    case 'summary_invalid_output':
      return 'The model did not return usable notes, even after a second try. Try again or choose another model.';
    case 'capture_failed':
      return 'The screen could not be captured. Try again.';
    default:
      return `${Name} returned an error that Sideglass does not recognise.`;
  }
}

const IdSchema = z.string().min(1).max(MAX_ID_LENGTH);
const ModelIdSchema = z.string().min(1).max(MAX_MODEL_ID_LENGTH);

export const ChatSendRequestSchema = z.strictObject({
  conversationId: IdSchema.nullable(),
  provider: ProviderIdSchema,
  model: ModelIdSchema,
  text: z.string().max(MAX_CHAT_TEXT_LENGTH * 2),
  /** An image held by the main process (issue 18). It is used once; the stored text gets a marker, not the image. */
  imageId: ImageIdSchema.optional(),
});
export type ChatSendRequest = z.infer<typeof ChatSendRequestSchema>;

export const ChatStopRequestSchema = z.strictObject({ conversationId: IdSchema });
export const ChatRetryRequestSchema = z.strictObject({
  conversationId: IdSchema,
  provider: ProviderIdSchema,
  model: ModelIdSchema,
});
export type ChatRetryRequest = z.infer<typeof ChatRetryRequestSchema>;
export const ConversationsGetRequestSchema = z.strictObject({ id: IdSchema });

export const ChatDeltaEventSchema = z.strictObject({
  type: z.literal('delta'),
  conversationId: z.string(),
  messageId: z.string(),
  /** The length of the reply text before this delta. A page whose text has another length reloads the conversation. */
  offset: z.number().int().nonnegative(),
  text: z.string(),
});
export const ChatFinishedEventSchema = z.strictObject({ type: z.literal('finished'), message: MessageSchema });
export const ChatEventSchema = z.discriminatedUnion('type', [ChatDeltaEventSchema, ChatFinishedEventSchema]);
export type ChatEvent = z.infer<typeof ChatEventSchema>;

export const ChatStartedSchema = z.strictObject({
  conversation: ConversationSchema,
  userMessage: MessageSchema.nullable(),
  assistantMessage: MessageSchema,
  /** True when older messages were left out of what the model sees. */
  trimmed: z.boolean(),
});
export type ChatStarted = z.infer<typeof ChatStartedSchema>;

export const ConversationWithMessagesSchema = z.strictObject({
  conversation: ConversationSchema,
  messages: z.array(MessageSchema),
});
export type ConversationWithMessages = z.infer<typeof ConversationWithMessagesSchema>;
