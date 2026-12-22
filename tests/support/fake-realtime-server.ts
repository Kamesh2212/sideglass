import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';

/** One accepted WebSocket connection, as the fake server saw it. */
export interface FakeConnection {
  headers: IncomingHttpHeaders;
  url: string;
  /** Parsed client events in arrival order. `input_audio_buffer.append` keeps only its byte count, not the audio. */
  events: Array<Record<string, unknown>>;
  appendCount: number;
  /** Decoded audio bytes received (24 kHz PCM16, so 48000 per second). */
  audioBytes: number;
  closed: boolean;
}

export interface FakeRealtimeOptions {
  /**
   * After this many audio bytes (48000 = 1 s) the server says "utterance N" word by word (deltas) and then completes
   * it. 0 turns this off and the test emits events itself.
   */
  autoUtteranceBytes?: number;
  /** What the automatic utterances say, in turn and then again from the start. Default: "utterance N". */
  utterances?: string[];
  /**
   * Answers `POST /openai/v1/responses` (a model request) with this text as a streamed reply. Without it, such
   * requests get a 404. Every request body is kept in `modelRequests`.
   */
  modelReply?: (body: Record<string, unknown>) => string | string[];
  /** An HTTP status to answer a model request with instead of the reply (a failing provider). null: reply normally. */
  modelStatus?: (body: Record<string, unknown>) => number | null;
  /** The ids `GET /openai/v1/models` lists. Without it, that request gets a 404. */
  modelIds?: string[];
}

export interface FakeRealtimeServer {
  /** `http://127.0.0.1:<port>`: the value for `SIDEGLASS_TEST_AI_BASE_URL`. */
  baseUrl: string;
  /** The address the adapter uses. */
  url: string;
  connections: FakeConnection[];
  /** Bodies of the model requests (`/openai/v1/responses`) received, in order. */
  modelRequests: Record<string, unknown>[];
  /** Sends an event to one connection (default: the newest). */
  emit(event: unknown, index?: number): void;
  /** Ends every open connection without a close handshake, as a network drop does. */
  dropAll(): void;
  /** Answers the next `count` upgrade requests with this HTTP status instead of accepting them. */
  rejectNext(status: number, count?: number): void;
  close(): Promise<void>;
}

const PATH = '/openai/v1/realtime';
const REASONS: Record<number, string> = { 401: 'Unauthorized', 429: 'Too Many Requests', 500: 'Internal Server Error' };

export async function startFakeRealtimeServer(options: FakeRealtimeOptions = {}): Promise<FakeRealtimeServer> {
  const autoBytes = options.autoUtteranceBytes ?? 0;
  const connections: FakeConnection[] = [];
  const sockets = new Map<FakeConnection, WebSocket>();
  const raw = new Set<Socket>();
  const rejections: number[] = [];
  let items = 0;
  const wss = new WebSocketServer({ noServer: true });
  const modelRequests: Record<string, unknown>[] = [];
  const server: Server = createServer((request, response) => {
    const route = (request.url ?? '').split('?')[0];
    if (request.method === 'GET' && route === '/openai/v1/models' && options.modelIds) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          object: 'list',
          data: options.modelIds.map((id, i) => ({
            id,
            object: 'model',
            created: 1_700_000_000 + i,
            owned_by: 'test',
          })),
        }),
      );
      return;
    }
    if (request.method === 'POST' && route === '/openai/v1/responses' && options.modelReply) {
      const chunks: Buffer[] = [];
      request.on('data', (c: Buffer) => chunks.push(c));
      request.on('end', () => {
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        } catch {
          // an empty or broken body is kept as {}
        }
        modelRequests.push(body);
        const status = options.modelStatus?.(body) ?? null;
        if (status !== null) {
          response.writeHead(status, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: { message: 'fake failure', type: 'fake_error' } }));
          return;
        }
        const send = (data: Record<string, unknown>) =>
          response.write(`event: ${String(data.type)}\ndata: ${JSON.stringify(data)}\n\n`);
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        send({ type: 'response.created', response: { id: 'resp_fake', status: 'in_progress' } });
        const reply = options.modelReply!(body);
        for (const delta of Array.isArray(reply) ? reply : [reply]) {
          send({ type: 'response.output_text.delta', item_id: 'i', output_index: 0, content_index: 0, delta });
        }
        send({
          type: 'response.completed',
          response: { id: 'resp_fake', status: 'completed', usage: { input_tokens: 5, output_tokens: 5 } },
        });
        response.end();
      });
      return;
    }
    response.writeHead(404).end();
  });
  server.on('connection', (socket) => {
    raw.add(socket);
    socket.on('close', () => raw.delete(socket));
  });
  server.on('upgrade', (request, socket, head) => {
    const rejection = rejections.shift();
    if (rejection !== undefined) {
      socket.end(
        `HTTP/1.1 ${rejection} ${REASONS[rejection] ?? 'Error'}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
      );
      return;
    }
    if ((request.url ?? '').split('?')[0] !== PATH) {
      socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      const connection: FakeConnection = {
        headers: request.headers,
        url: request.url ?? '',
        events: [],
        appendCount: 0,
        audioBytes: 0,
        closed: false,
      };
      connections.push(connection);
      sockets.set(connection, ws);
      let sinceUtterance = 0;
      ws.on('close', () => (connection.closed = true));
      ws.on('message', (data) => {
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(String(data)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (event.type === 'input_audio_buffer.append') {
          const bytes = Buffer.from(String(event.audio ?? ''), 'base64').length;
          connection.appendCount++;
          connection.audioBytes += bytes;
          connection.events.push({ type: event.type, bytes });
          sinceUtterance += bytes;
          if (autoBytes > 0 && sinceUtterance >= autoBytes) {
            sinceUtterance = 0;
            const id = `item_${++items}`;
            const said = options.utterances?.length
              ? options.utterances[(items - 1) % options.utterances.length]!
              : null;
            const words = said ? said.split(' ') : [`utterance`, `${items}`];
            // What a server-VAD transcription session sends when the speaker stops, before the text follows.
            ws.send(JSON.stringify({ type: 'input_audio_buffer.speech_stopped', item_id: id, audio_end_ms: 1000 }));
            words.forEach((word, i) =>
              ws.send(
                JSON.stringify({
                  type: 'conversation.item.input_audio_transcription.delta',
                  item_id: id,
                  content_index: 0,
                  delta: i === 0 ? word : ` ${word}`,
                }),
              ),
            );
            ws.send(
              JSON.stringify({
                type: 'conversation.item.input_audio_transcription.completed',
                item_id: id,
                content_index: 0,
                transcript: words.join(' '),
              }),
            );
          }
          return;
        }
        connection.events.push(event);
        if (event.type === 'session.update') {
          ws.send(JSON.stringify({ type: 'session.updated', session: (event as { session?: unknown }).session }));
        }
      });
      ws.send(JSON.stringify({ type: 'session.created', session: { type: 'transcription' } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    url: `ws://127.0.0.1:${port}${PATH}?intent=transcription`,
    connections,
    modelRequests,
    emit(event, index = connections.length - 1) {
      const connection = connections[index];
      const ws = connection ? sockets.get(connection) : undefined;
      ws?.send(typeof event === 'string' ? event : JSON.stringify(event));
    },
    dropAll() {
      for (const [connection, ws] of sockets) if (!connection.closed) ws.terminate();
    },
    rejectNext(status, count = 1) {
      for (let i = 0; i < count; i++) rejections.push(status);
    },
    async close() {
      for (const ws of sockets.values()) ws.terminate();
      for (const socket of raw) socket.destroy();
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
