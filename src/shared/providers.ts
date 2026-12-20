import { z } from 'zod';

export const PROVIDER_IDS = ['openai', 'anthropic'] as const;
export const ProviderIdSchema = z.enum(PROVIDER_IDS);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const PROVIDER_NAMES: Record<ProviderId, string> = {
  openai: 'OpenAI (GPT)',
  anthropic: 'Anthropic (Claude)',
};
