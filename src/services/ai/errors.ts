import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { AppFailure, type ErrorCode } from '../../shared/errors';
import type { ProviderId } from '../../shared/providers';

const SHORT_NAME: Record<ProviderId, string> = { openai: 'OpenAI', anthropic: 'Anthropic' };

const RETRYABLE: ReadonlySet<ErrorCode> = new Set(['rate_limited', 'overloaded', 'timeout', 'network']);

/** The text is fixed per code. It never contains the provider's own message, a request body, a header or a key. */
function text(code: ErrorCode, provider: ProviderId): string {
  const name = SHORT_NAME[provider];
  switch (code) {
    case 'invalid_key':
      return `${name} did not accept the API key. Check the key in Settings.`;
    case 'access_denied':
      return `Your ${name} key does not have access to this. Check the key's permissions with ${name}.`;
    case 'model_unavailable':
      return `${name} does not offer this model to your account. Choose another model.`;
    case 'quota':
      return `Your ${name} account is out of credit or has reached its spending limit. Check your billing with ${name}.`;
    case 'rate_limited':
      return `${name} is limiting requests right now. Wait a moment and try again.`;
    case 'context_too_long':
      return 'The conversation is too long for this model. Start a new conversation or choose a model that takes more text.';
    case 'overloaded':
      return `${name} is busy or having problems. Try again in a moment.`;
    case 'timeout':
      return `${name} took too long to answer. Try again.`;
    case 'network':
      return `Could not reach ${name}. Check your internet connection and try again.`;
    case 'cancelled':
      return 'Stopped.';
    default:
      return `${name} returned an error that Sideglass does not recognise.`;
  }
}

export function providerFailure(code: ErrorCode, provider: ProviderId): AppFailure {
  return new AppFailure(code, text(code, provider), RETRYABLE.has(code));
}

/** What both mappers read from an SDK error. Plain data, so one decision function can serve both providers. */
interface Facts {
  status: number | undefined;
  type: string | null;
  code: string | null;
  /** Anthropic's `details.error_code`. */
  errorCode: string | null;
}

function lower(value: unknown): string | null {
  return typeof value === 'string' ? value.toLowerCase() : null;
}

const SERVER_NAMES = new Set(['api_error', 'server_error', 'server_is_overloaded', 'overloaded_error']);
const RATE_NAMES = new Set(['rate_limit_error', 'rate_limit_exceeded']);

function isServerSide(f: Facts): boolean {
  return (
    (f.status !== undefined && f.status >= 500) ||
    (f.type !== null && SERVER_NAMES.has(f.type)) ||
    (f.code !== null && SERVER_NAMES.has(f.code))
  );
}

function isRateLimit(f: Facts): boolean {
  return f.status === 429 || (f.type !== null && RATE_NAMES.has(f.type)) || (f.code !== null && RATE_NAMES.has(f.code));
}

function isAbort(error: unknown): boolean {
  return (
    error instanceof OpenAI.APIUserAbortError ||
    error instanceof Anthropic.APIUserAbortError ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export interface MapOptions {
  /** Set when the error came while reading a stream: an error with no HTTP facts then means a broken stream. */
  streaming?: boolean;
}

/** Decisions that do not depend on the provider's wording. Returns null when none applies. */
function commonCode(error: unknown, f: Facts, options: MapOptions): ErrorCode | 'continue' {
  if (isAbort(error)) return 'cancelled';
  // Timeouts come before network (a timeout is a kind of connection error) and before 5xx (504).
  if (error instanceof OpenAI.APIConnectionTimeoutError || error instanceof Anthropic.APIConnectionTimeoutError) {
    return 'timeout';
  }
  if (error instanceof OpenAI.APIConnectionError || error instanceof Anthropic.APIConnectionError) return 'network';
  if (f.status === 408 || f.status === 504) return 'timeout';
  const isSdkError = error instanceof OpenAI.APIError || error instanceof Anthropic.APIError;
  if (!isSdkError) return options.streaming ? 'network' : 'unknown';
  return 'continue';
}

function openAIFacts(error: unknown): Facts {
  const e = error as { status?: unknown; type?: unknown; code?: unknown };
  return {
    status: typeof e.status === 'number' ? e.status : undefined,
    type: lower(e.type),
    code: lower(e.code),
    errorCode: null,
  };
}

const OPENAI_QUOTA_EXACT = new Set(['insufficient_quota', 'credit_balance_exhausted', 'billing_not_active']);

function isOpenAIQuota(f: Facts): boolean {
  return [f.code, f.type].some(
    (v) =>
      v !== null &&
      (OPENAI_QUOTA_EXACT.has(v) || v.endsWith('_spend_limit_exceeded') || v.endsWith('_usage_limit_exceeded')),
  );
}

/** Maps anything thrown by the OpenAI SDK, or an error event inside a stream, to an `AppFailure`. */
export function mapOpenAIError(error: unknown, options: MapOptions = {}): AppFailure {
  if (error instanceof AppFailure) return error;
  const f = openAIFacts(error);
  const common = commonCode(error, f, options);
  if (common !== 'continue') return providerFailure(common, 'openai');
  return providerFailure(classifyOpenAI(f), 'openai');
}

/** For a `code` carried by an event inside the stream (`error` and `response.failed`), which has no status. */
export function mapOpenAIEventError(code: string | null | undefined): AppFailure {
  return providerFailure(
    classifyOpenAI({ status: undefined, type: null, code: lower(code), errorCode: null }),
    'openai',
  );
}

function classifyOpenAI(f: Facts): ErrorCode {
  if (isOpenAIQuota(f)) return 'quota';
  if (isRateLimit(f)) return 'rate_limited';
  if (f.code === 'context_length_exceeded') return 'context_too_long';
  if (f.status === 401 || f.code === 'invalid_api_key') return 'invalid_key';
  if (f.status === 403) return 'access_denied';
  if (f.status === 404 || f.code === 'model_not_found') return 'model_unavailable';
  if (isServerSide(f)) return 'overloaded';
  return 'unknown';
}

function anthropicFacts(error: unknown): Facts & { apiMessage: string | null } {
  const e = error as { status?: unknown; type?: unknown; errorCode?: unknown; apiMessage?: unknown };
  return {
    status: typeof e.status === 'number' ? e.status : undefined,
    type: lower(e.type),
    code: null,
    errorCode: lower(e.errorCode),
    apiMessage: typeof e.apiMessage === 'string' ? e.apiMessage : null,
  };
}

/**
 * Anthropic has no machine code for "prompt too long" or "credit balance empty": both arrive as a 400
 * `invalid_request_error` with only English text. This is the one place that reads that text. If the wording changes
 * the hint is lost and the error becomes `unknown`, which is acceptable. The text is never passed on.
 */
export function anthropicBadRequestHint(apiMessage: string | null): 'context_too_long' | 'quota' | null {
  const message = apiMessage?.toLowerCase() ?? '';
  if (message.includes('prompt is too long')) return 'context_too_long';
  if (message.includes('credit balance is too low')) return 'quota';
  return null;
}

/** Maps anything thrown by the Anthropic SDK, or an error event inside a stream, to an `AppFailure`. */
export function mapAnthropicError(error: unknown, options: MapOptions = {}): AppFailure {
  if (error instanceof AppFailure) return error;
  const f = anthropicFacts(error);
  const common = commonCode(error, f, options);
  if (common !== 'continue') return providerFailure(common, 'anthropic');
  return providerFailure(classifyAnthropic(f), 'anthropic');
}

function classifyAnthropic(f: Facts & { apiMessage: string | null }): ErrorCode {
  if (f.status === 402 || f.type === 'billing_error') return 'quota';
  if (
    f.errorCode !== null &&
    f.errorCode.endsWith('spend_limit_reached') &&
    (f.status === 429 || f.status === undefined)
  ) {
    return 'quota';
  }
  const badRequest = f.status === 400 || f.type === 'invalid_request_error';
  const hint = badRequest ? anthropicBadRequestHint(f.apiMessage) : null;
  if (hint === 'quota') return 'quota';
  if (isRateLimit(f)) return 'rate_limited';
  if (f.status === 413 || f.type === 'request_too_large' || hint === 'context_too_long') return 'context_too_long';
  if (f.status === 401 || f.type === 'authentication_error') return 'invalid_key';
  if (f.status === 403 || f.type === 'permission_error') return 'access_denied';
  if (f.status === 404 || f.type === 'not_found_error') return 'model_unavailable';
  if (isServerSide(f)) return 'overloaded';
  return 'unknown';
}
