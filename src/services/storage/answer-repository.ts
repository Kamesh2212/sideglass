import type { DatabaseSync } from 'node:sqlite';
import {
  ANSWER_KINDS,
  ANSWER_STATUSES,
  type AnswerKind,
  type AnswerResponse,
  type AnswerStatus,
} from '../../shared/answers';
import { AppFailure, ERROR_CODES, type ErrorCode } from '../../shared/errors';
import { PROVIDER_IDS, type ProviderId } from '../../shared/providers';
import { FieldCipherError, type FieldCipher, type FieldPlace } from './field-cipher';
import { parseRefs } from './knowledge-refs';

export interface AnswerRepositoryOptions {
  db: DatabaseSync;
  /** Throws `AppFailure('history_locked')` while the history key is not ready. */
  cipher: () => FieldCipher;
  now: () => number;
  newId: () => string;
}

export interface NewAnswer {
  sessionId: string;
  eventId: string | null;
  parentId: string | null;
  kind: AnswerKind;
  question: string;
  provider: ProviderId;
  model: string;
  /** `answer@2` */
  promptVersion: string;
  modeId: string | null;
  knowledgeRefs?: string[];
}

export interface AnswerPatch {
  content?: string;
  status?: AnswerStatus;
  errorCode?: ErrorCode | null;
  firstTokenMs?: number | null;
  totalMs?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
}

export interface AnswerRepository {
  /** Status `streaming`, empty content. Fails with `not_found` when the session does not exist. */
  create(input: NewAnswer): AnswerResponse;
  update(id: string, patch: AnswerPatch): AnswerResponse;
  get(id: string): AnswerResponse;
  /** In the order they were made. */
  list(sessionId: string): AnswerResponse[];
  /** Crash recovery: answers left `streaming` become `failed` / `interrupted`. Needs no key. Returns how many changed. */
  failInterrupted(): number;
}

const STORAGE = 'The suggested answers could not be read or written.';
const NOT_FOUND = 'That answer does not exist.';

interface Row {
  id: string;
  session_id: string;
  event_id: string | null;
  parent_id: string | null;
  kind: string;
  question: Uint8Array | null;
  provider: string | null;
  model: string | null;
  prompt_version: string;
  mode_id: string | null;
  knowledge_refs: string | null;
  content: Uint8Array;
  status: string;
  error_code: string | null;
  first_token_ms: number | null;
  total_ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  created_at: number;
}

const asKind = (v: string): AnswerKind =>
  (ANSWER_KINDS as readonly string[]).includes(v) ? (v as AnswerKind) : 'answer';
const asStatus = (v: string): AnswerStatus =>
  (ANSWER_STATUSES as readonly string[]).includes(v) ? (v as AnswerStatus) : 'failed';
const asProvider = (v: string | null): ProviderId | null =>
  v !== null && (PROVIDER_IDS as readonly string[]).includes(v) ? (v as ProviderId) : null;
const asCode = (v: string | null): ErrorCode | null =>
  v === null ? null : (ERROR_CODES as readonly string[]).includes(v) ? (v as ErrorCode) : 'unknown';

const place = (column: 'content' | 'question', id: string, sessionId: string): FieldPlace => ({
  table: 'ai_responses',
  column,
  rowId: id,
  conversationId: sessionId,
});

export function createAnswerRepository(options: AnswerRepositoryOptions): AnswerRepository {
  const { db } = options;

  function guard<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof AppFailure) throw error;
      throw new AppFailure('storage_failed', STORAGE, true);
    }
  }

  function responseFrom(row: Row): AnswerResponse {
    let content: string | null;
    let question: string | null = null;
    let unreadable = false;
    try {
      content = options.cipher().decrypt(place('content', row.id, row.session_id), row.content);
      if (row.question) question = options.cipher().decrypt(place('question', row.id, row.session_id), row.question);
    } catch (error) {
      if (!(error instanceof FieldCipherError)) throw error;
      content = null;
      question = null;
      unreadable = true;
    }
    return {
      id: row.id,
      sessionId: row.session_id,
      eventId: row.event_id,
      parentId: row.parent_id,
      kind: asKind(row.kind),
      question,
      content,
      unreadable,
      status: asStatus(row.status),
      provider: asProvider(row.provider),
      model: row.model,
      promptVersion: row.prompt_version,
      modeId: row.mode_id,
      knowledgeRefs: parseRefs(row.knowledge_refs),
      errorCode: asCode(row.error_code),
      firstTokenMs: row.first_token_ms,
      totalMs: row.total_ms,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      createdAt: row.created_at,
    };
  }

  const row = (id: string): Row => {
    const found = db.prepare('SELECT * FROM ai_responses WHERE id = ?').get(id) as Row | undefined;
    if (!found) throw new AppFailure('not_found', NOT_FOUND);
    return found;
  };

  return {
    create: (input) =>
      guard(() => {
        const exists = db.prepare('SELECT 1 AS one FROM sessions WHERE id = ?').get(input.sessionId);
        if (!exists) throw new AppFailure('not_found', 'That session does not exist.');
        const id = options.newId();
        const cipher = options.cipher();
        db.prepare(
          `INSERT INTO ai_responses (id, session_id, event_id, parent_id, kind, question, provider, model, prompt_version, mode_id, knowledge_refs, content, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'streaming', ?)`,
        ).run(
          id,
          input.sessionId,
          input.eventId,
          input.parentId,
          input.kind,
          cipher.encrypt(place('question', id, input.sessionId), input.question),
          input.provider,
          input.model,
          input.promptVersion,
          input.modeId,
          input.knowledgeRefs && input.knowledgeRefs.length > 0 ? JSON.stringify(input.knowledgeRefs) : null,
          cipher.encrypt(place('content', id, input.sessionId), ''),
          options.now(),
        );
        return responseFrom(row(id));
      }),

    update: (id, patch) =>
      guard(() => {
        const current = row(id);
        const has = <K extends keyof AnswerPatch>(key: K) => Object.prototype.hasOwnProperty.call(patch, key);
        db.prepare(
          `UPDATE ai_responses SET content = ?, status = ?, error_code = ?, first_token_ms = ?, total_ms = ?, input_tokens = ?, output_tokens = ? WHERE id = ?`,
        ).run(
          patch.content === undefined
            ? current.content
            : options.cipher().encrypt(place('content', id, current.session_id), patch.content),
          patch.status ?? current.status,
          has('errorCode') ? (patch.errorCode ?? null) : current.error_code,
          has('firstTokenMs') ? (patch.firstTokenMs ?? null) : current.first_token_ms,
          has('totalMs') ? (patch.totalMs ?? null) : current.total_ms,
          has('inputTokens') ? (patch.inputTokens ?? null) : current.input_tokens,
          has('outputTokens') ? (patch.outputTokens ?? null) : current.output_tokens,
          id,
        );
        return responseFrom(row(id));
      }),

    get: (id) => guard(() => responseFrom(row(id))),

    list: (sessionId) =>
      guard(() =>
        (
          db
            .prepare('SELECT * FROM ai_responses WHERE session_id = ? ORDER BY created_at, rowid')
            .all(sessionId) as unknown as Row[]
        ).map(responseFrom),
      ),

    failInterrupted: () =>
      guard(() =>
        Number(
          db
            .prepare("UPDATE ai_responses SET status = 'failed', error_code = 'interrupted' WHERE status = 'streaming'")
            .run().changes,
        ),
      ),
  };
}
