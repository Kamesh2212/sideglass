import { AppFailure } from '../../shared/errors';
import { PARSE_TIMEOUT_MS } from '../../shared/knowledge';
import type { WorkerKind } from './parsers';

/** What the host sends to the parser process, and what it sends back. No file name, no path: bytes only. */
export interface ParseRequest {
  kind: WorkerKind;
  data: Uint8Array;
}
export type ParseReply = { ok: true; text: string } | { ok: false };

/** One parser process, started for one file. The Electron one is in `src/main/knowledge-process.ts`. */
export interface WorkerHandle {
  send(request: ParseRequest): void;
  onMessage(listener: (reply: ParseReply) => void): void;
  onExit(listener: () => void): void;
  kill(): void;
}

export type ParseBytes = (kind: WorkerKind, data: Uint8Array) => Promise<string>;

export interface ParserHostOptions {
  spawn: () => WorkerHandle;
  timeoutMs?: number;
}

/**
 * Parses in a separate process, one per file, so a bad file can neither freeze nor crash the app: after the time
 * limit, or when the process dies, the process is killed and the file fails. Never rejects with anything but an
 * `AppFailure` (`timeout` or `knowledge_unreadable`).
 */
export function createParserHost(options: ParserHostOptions): ParseBytes {
  const timeoutMs = options.timeoutMs ?? PARSE_TIMEOUT_MS;
  return (kind, data) =>
    new Promise<string>((resolve, reject) => {
      let settled = false;
      let worker: WorkerHandle | null = null;
      const finish = (action: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          worker?.kill();
        } catch {
          // Already gone.
        }
        action();
      };
      const timer = setTimeout(
        () => finish(() => reject(new AppFailure('timeout', 'Reading this file took too long.'))),
        timeoutMs,
      );
      try {
        worker = options.spawn();
        worker.onMessage((reply) =>
          finish(() =>
            reply.ok && typeof reply.text === 'string'
              ? resolve(reply.text)
              : reject(new AppFailure('knowledge_unreadable', 'This file could not be read.')),
          ),
        );
        worker.onExit(() =>
          finish(() => reject(new AppFailure('knowledge_unreadable', 'This file could not be read.'))),
        );
        worker.send({ kind, data });
      } catch {
        finish(() => reject(new AppFailure('knowledge_unreadable', 'This file could not be read.')));
      }
    });
}
