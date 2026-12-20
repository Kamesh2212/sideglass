import { z } from 'zod';

export const HISTORY_LOCK_REASONS = [
  'key_missing',
  'key_unreadable',
  'key_wrong',
  'credentials_damaged',
  'encryption_unavailable',
  'storage_failed',
] as const;
export const HistoryLockReasonSchema = z.enum(HISTORY_LOCK_REASONS);
export type HistoryLockReason = z.infer<typeof HistoryLockReasonSchema>;

/** Whether saved conversations can be read. `locked` says why; nothing is changed while locked except by `clear`. */
export const HistoryStateSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('ready') }),
  z.strictObject({ state: z.literal('locked'), reason: HistoryLockReasonSchema }),
]);
export type HistoryState = z.infer<typeof HistoryStateSchema>;
