import { z } from 'zod';
import { ERROR_CODES } from './errors';
import { ProviderIdSchema, type ProviderId } from './providers';

/** Checked against the official model docs on this date. Change both together. */
export const DEFAULT_MODELS_CHECKED = '2026-12-20';
export const DEFAULT_MODELS: Record<ProviderId, string> = {
  openai: 'gpt-6.2-sol',
  anthropic: 'claude-opus-5-5',
};

export const ModelInfoSchema = z.strictObject({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  contextWindow: z.number().int().positive().nullable(),
  maxOutputTokens: z.number().int().positive().nullable(),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

export const TokenUsageSchema = z.strictObject({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
});
export type TokenUsage = z.infer<typeof TokenUsageSchema>;

export const AppErrorSchema = z.strictObject({
  code: z.enum(ERROR_CODES),
  message: z.string(),
  retryable: z.boolean(),
});

export const ModelListSchema = z.strictObject({
  provider: ProviderIdSchema,
  models: z.array(ModelInfoSchema),
  defaultModel: z.string(),
  source: z.enum(['live', 'cache', 'default']),
  fetchedAt: z.number().nullable(),
  error: AppErrorSchema.nullable(),
});
export type ModelList = z.infer<typeof ModelListSchema>;

export const ModelsListRequestSchema = z.strictObject({
  provider: ProviderIdSchema,
  refresh: z.boolean().optional(),
});
