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
}

export interface FakeRealtimeServer {
  /** `http://127.0.0.1:<port>`: the value for `SIDEGLASS_TEST_AI_BASE_URL`. */
  baseUrl: string;
  /** The address the adapter uses. */
  url: string;
  connections: FakeConnection[];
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
  const server: Server = createServer((_request, response) => response.writeHead(404).end());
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
            const words = [`utterance`, `${items}`];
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
