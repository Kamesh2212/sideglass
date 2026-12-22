import { describe, expect, it } from 'vitest';
import {
  createParserHost,
  type ParseReply,
  type ParseRequest,
  type WorkerHandle,
} from '../../src/services/knowledge/parser-host';

interface Fake extends WorkerHandle {
  killed: number;
  requests: ParseRequest[];
  reply(message: ParseReply): void;
  exit(): void;
}
function fakeWorker(): Fake {
  let onMessage: (reply: ParseReply) => void = () => undefined;
  let onExit: () => void = () => undefined;
  const fake: Fake = {
    killed: 0,
    requests: [],
    send: (request) => void fake.requests.push(request),
    onMessage: (listener) => void (onMessage = listener),
    onExit: (listener) => void (onExit = listener),
    kill: () => void fake.killed++,
    reply: (message) => onMessage(message),
    exit: () => onExit(),
  };
  return fake;
}

describe('parser host', () => {
  it('sends the bytes, returns the text and kills the process', async () => {
    const worker = fakeWorker();
    const parse = createParserHost({ spawn: () => worker });
    const result = parse('pdf', new Uint8Array([1, 2]));
    expect(worker.requests).toEqual([{ kind: 'pdf', data: new Uint8Array([1, 2]) }]);
    worker.reply({ ok: true, text: 'hello' });
    await expect(result).resolves.toBe('hello');
    expect(worker.killed).toBe(1);
  });

  it('fails with knowledge_unreadable when the parser reports a failure', async () => {
    const worker = fakeWorker();
    const result = createParserHost({ spawn: () => worker })('docx', new Uint8Array());
    worker.reply({ ok: false });
    await expect(result).rejects.toMatchObject({ error: { code: 'knowledge_unreadable' } });
  });

  it('fails with knowledge_unreadable when the process dies', async () => {
    const worker = fakeWorker();
    const result = createParserHost({ spawn: () => worker })('pdf', new Uint8Array());
    worker.exit();
    await expect(result).rejects.toMatchObject({ error: { code: 'knowledge_unreadable' } });
  });

  it('kills a process that does not answer in time and fails with timeout', async () => {
    const worker = fakeWorker();
    const result = createParserHost({ spawn: () => worker, timeoutMs: 20 })('pdf', new Uint8Array());
    await expect(result).rejects.toMatchObject({ error: { code: 'timeout' } });
    expect(worker.killed).toBe(1);
  });

  it('ignores a late reply after the timeout', async () => {
    const worker = fakeWorker();
    const result = createParserHost({ spawn: () => worker, timeoutMs: 10 })('pdf', new Uint8Array());
    await expect(result).rejects.toBeDefined();
    worker.reply({ ok: true, text: 'late' });
    expect(worker.killed).toBe(1);
  });

  it('fails with knowledge_unreadable when the process cannot be started', async () => {
    const parse = createParserHost({
      spawn: () => {
        throw new Error('no process');
      },
    });
    await expect(parse('pdf', new Uint8Array())).rejects.toMatchObject({ error: { code: 'knowledge_unreadable' } });
  });
});
