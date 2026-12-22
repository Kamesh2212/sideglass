export const ERROR_CODES = [
  'invalid_request',
  'forbidden',
  'storage_failed',
  'internal',
  'invalid_shortcut',
  'shortcut_unavailable',
  'shortcut_conflict',
  'capture_failed',
  'encryption_unavailable',
  'credentials_damaged',
  'invalid_key_format',
  'missing_key',
  // Conversation storage (issue 07)
  'history_locked',
  'not_found',
  'interrupted',
  // Chat engine (issue 08)
  'busy',
  // Audio capture (issue 12)
  'audio_permission_denied',
  'audio_device_lost',
  'audio_unavailable',
  'audio_loopback_unsupported',
  // Listening sessions (issue 14)
  'session_invalid_state',
  'no_audio_source',
  // Screen context (issue 18)
  'screen_context_off',
  'image_invalid',
  'image_not_available',
  // Meeting notes (issue 19)
  'summary_invalid_output',
  // Knowledge base (issue 20)
  'knowledge_unsupported',
  'knowledge_too_large',
  'knowledge_unreadable',
  'knowledge_limit',
  // Provider errors (issue 06)
  'invalid_key',
  'access_denied',
  'model_unavailable',
  'quota',
  'rate_limited',
  'context_too_long',
  'overloaded',
  'timeout',
  'network',
  'cancelled',
  'unknown',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface AppError {
  code: ErrorCode;
  message: string;
  retryable: boolean;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail(code: ErrorCode, message: string, retryable = false): Result<never> {
  return { ok: false, error: { code, message, retryable } };
}

/** Throw this from a handler or service to return a chosen error. Any other exception becomes a generic `internal` error. */
export class AppFailure extends Error {
  readonly error: AppError;
  constructor(code: ErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'AppFailure';
    this.error = { code, message, retryable };
  }
}
