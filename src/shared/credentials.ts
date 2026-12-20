import { z } from 'zod';
import { PROVIDER_IDS, ProviderIdSchema } from './providers';

/** What the page may know about a key: whether it is set, and its last 4 characters. Never the key. */
export const ProviderKeyStatusSchema = z.strictObject({
  state: z.enum(['missing', 'set', 'unreadable']),
  last4: z.string().length(4).nullable(),
});
export type ProviderKeyStatus = z.infer<typeof ProviderKeyStatusSchema>;

export const CredentialsStatusSchema = z.strictObject({
  storage: z.enum(['ok', 'unavailable', 'damaged']),
  providers: z.strictObject(
    Object.fromEntries(PROVIDER_IDS.map((id) => [id, ProviderKeyStatusSchema])) as Record<
      (typeof PROVIDER_IDS)[number],
      typeof ProviderKeyStatusSchema
    >,
  ),
});
export type CredentialsStatus = z.infer<typeof CredentialsStatusSchema>;

export const MAX_KEY_REQUEST_LENGTH = 1000;
export const CredentialsSetRequestSchema = z.strictObject({
  provider: ProviderIdSchema,
  key: z.string().max(MAX_KEY_REQUEST_LENGTH),
});
export const CredentialsDeleteRequestSchema = z.strictObject({ provider: ProviderIdSchema });
