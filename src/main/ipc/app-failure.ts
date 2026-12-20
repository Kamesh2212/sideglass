import type { AppError, ErrorCode } from '../../shared/errors';

/** Throw this from a handler to return a chosen error. Any other exception becomes a generic `internal` error. */
export class AppFailure extends Error {
  readonly error: AppError;
  constructor(code: ErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'AppFailure';
    this.error = { code, message, retryable };
  }
}
