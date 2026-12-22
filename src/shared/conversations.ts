import { z } from 'zod';
import { ERROR_CODES } from './errors';
import { ProviderIdSchema } from './providers';

export const MAX_TITLE_LENGTH = 200;
export const MAX_TEXT_LENGTH = 1_000_000;

export const MessageRoleSchema = z.enum(['user', 'assistant']);
export type MessageRole = z.infer<typeof MessageRoleSchema>;
export const MessageStatusSchema = z.enum(['complete', 'streaming', 'stopped', 'failed']);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

export const STOP_REASONS = ['end', 'length', 'refusal', 'other'] as const;
export const StopReasonSchema = z.enum(STOP_REASONS);
export type StopReason = z.infer<typeof StopReasonSchema>;

export const TitleSchema = z.string().max(MAX_TITLE_LENGTH);
export const MessageTextSchema = z.string().max(MAX_TEXT_LENGTH);

/** `title` is null, and `unreadable` true, when the stored title cannot be decrypted. */
export const ConversationSchema = z.strictObject({
  id: z.string(),
  title: z.string().nullable(),
  unreadable: z.boolean(),
  provider: ProviderIdSchema.nullable(),
  model: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Conversation = z.infer<typeof ConversationSchema>;

/** `text` is null, and `unreadable` true, when the stored content cannot be decrypted. */
export const MessageSchema = z.strictObject({
  id: z.string(),
  conversationId: z.string(),
  seq: z.number().int(),
  role: MessageRoleSchema,
  text: z.string().nullable(),
  unreadable: z.boolean(),
  status: MessageStatusSchema,
  provider: ProviderIdSchema.nullable(),
  model: z.string().nullable(),
  errorCode: z.enum(ERROR_CODES).nullable(),
  stopReason: StopReasonSchema.nullable(),
  /** The ids of the knowledge items whose excerpts went into the request that made this reply (issue 20). */
  knowledgeRefs: z.array(z.string()),
  createdAt: z.number().int(),
});
export type Message = z.infer<typeof MessageSchema>;

export const NewConversationSchema = z.strictObject({
  title: TitleSchema,
  provider: ProviderIdSchema.nullable(),
  model: z.string().max(200).nullable(),
});
export type NewConversation = z.infer<typeof NewConversationSchema>;

export const NewMessageSchema = z.strictObject({
  role: MessageRoleSchema,
  text: MessageTextSchema,
  status: MessageStatusSchema,
  provider: ProviderIdSchema.nullable(),
  model: z.string().max(200).nullable(),
  knowledgeRefs: z.array(z.string()).optional(),
});
export type NewMessage = z.infer<typeof NewMessageSchema>;

export const MessagePatchSchema = z.strictObject({
  text: MessageTextSchema.optional(),
  status: MessageStatusSchema.optional(),
  errorCode: z.enum(ERROR_CODES).nullable().optional(),
  stopReason: StopReasonSchema.nullable().optional(),
  /** Issue 22: numbers only. */
  firstTokenMs: z.number().int().min(0).nullable().optional(),
  totalMs: z.number().int().min(0).nullable().optional(),
  inputTokens: z.number().int().min(0).nullable().optional(),
  outputTokens: z.number().int().min(0).nullable().optional(),
});
export type MessagePatch = z.infer<typeof MessagePatchSchema>;

const ConversationIdSchema = z.string().min(1).max(100);

export const ConversationsRenameRequestSchema = z.strictObject({
  id: ConversationIdSchema,
  // Trimmed first, so a title of spaces is refused as empty.
  title: z
    .string()
    .trim()
    .min(1, 'The title cannot be empty.')
    .max(MAX_TITLE_LENGTH, 'The title is too long (200 characters at most).'),
});
export const ConversationsDeleteRequestSchema = z.strictObject({ id: ConversationIdSchema });
export const EXPORT_FORMATS = ['markdown', 'json'] as const;
export const ExportFormatSchema = z.enum(EXPORT_FORMATS);
export type ExportFormat = z.infer<typeof ExportFormatSchema>;
export const ConversationsExportRequestSchema = z.strictObject({
  id: ConversationIdSchema,
  format: ExportFormatSchema,
});
export const ExportResultSchema = z.strictObject({ saved: z.boolean(), path: z.string().nullable() });
export type ExportResult = z.infer<typeof ExportResultSchema>;
