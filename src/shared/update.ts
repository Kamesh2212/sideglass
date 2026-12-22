import { z } from 'zod';

/** Issue 24: why an update check failed. Only these codes are shown and logged, never an address or a message. */
export const UPDATE_ERROR_CODES = ['update_offline', 'update_failed', 'update_no_release'] as const;
export const UpdateErrorCodeSchema = z.enum(UPDATE_ERROR_CODES);
export type UpdateErrorCode = z.infer<typeof UpdateErrorCodeSchema>;

/**
 * What Settings > About shows and the "update ready" notice reads.
 * - `supported`: false in an unpackaged build and in a copy that was not installed by Squirrel (no `Update.exe`).
 * - `phase`: `ready` means the new version is downloaded and waits for a restart.
 * - `result`: the outcome of the last finished check; null before the first one.
 */
export const UpdateStatusSchema = z.strictObject({
  enabled: z.boolean(),
  supported: z.boolean(),
  phase: z.enum(['idle', 'checking', 'downloading', 'ready']),
  lastCheck: z.number().int().nullable(),
  result: z.union([z.literal('up_to_date'), z.literal('ready'), UpdateErrorCodeSchema]).nullable(),
});
export type UpdateStatus = z.infer<typeof UpdateStatusSchema>;

export const IDLE_UPDATE_STATUS: Readonly<UpdateStatus> = Object.freeze({
  enabled: false,
  supported: false,
  phase: 'idle',
  lastCheck: null,
  result: null,
});

export const UPDATE_RESULT_TEXT: Readonly<Record<NonNullable<UpdateStatus['result']>, string>> = {
  up_to_date: 'You have the latest version.',
  ready: 'An update is ready. Restart to apply it.',
  update_offline: 'Could not reach the update server. Check your internet connection.',
  update_failed: 'The update check failed. It will be tried again later.',
  update_no_release: 'No release was found for this app yet.',
};
