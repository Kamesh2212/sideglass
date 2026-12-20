export type ErrorCode =
  | 'invalid_request'
  | 'forbidden'
  | 'storage_failed'
  | 'internal'
  | 'invalid_shortcut'
  | 'shortcut_unavailable'
  | 'capture_failed';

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
