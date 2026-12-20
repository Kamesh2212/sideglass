import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

/** One request the server received. */
export interface Exchange {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
  /** The parsed body, or undefined when it is empty or not JSON. */
  json: unknown;
  /** True once the client closed the connection before the reply was finished. */
  closedEarly: boolean;
}

/** Writes a Server-Sent Events reply piece by piece, with control over timing. */
export interface SseWriter {
  /** `event: name` and `data: <json>`; a string is sent as it is. */
  event(name: string | null, data: unknown): void;
  /** Raw bytes, so a test can split an event or a multi-byte character across writes. */
  raw(chunk: string | Uint8Array): void;
  /** `: comment` line, as keep-alive pings do. */
  comment(text: string): void;
  end(): void;
  /** Drops the connection without finishing the reply. */
  destroy(): void;
}

export interface ReplyContext {
  exchange: Exchange;
  json(status: number, body: unknown, headers?: Record<string, string>): void;
  sse(status?: number, headers?: Record<string, string>): SseWriter;
  /** Sends a status and a plain body. */
  text(status: number, body: string, headers?: Record<string, string>): void;
  /** Resolves when the client closes the connection before the reply is finished. */
  closed: Promise<void>;
  sleep(ms: number): Promise<void>;
}

export type Reply = (context: ReplyContext) => void | Promise<void>;

export interface AiServer {
  /** `http://127.0.0.1:<port>`, the value for `SIDEGLASS_TEST_AI_BASE_URL`. */
  baseUrl: string;
  port: number;
  /** Queues replies for a path, used one per request in order. An unscripted request gets a 599. */
  script(path: string, ...replies: Reply[]): void;
  requests(path?: string): Exchange[];
  /** Number of TCP connections ever accepted. */
  connections(): number;
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function makeSse(response: ServerResponse): SseWriter {
  const write = (chunk: string | Uint8Array) => {
    if (!response.destroyed && !response.writableEnded) response.write(chunk);
  };
  return {
    event(name, data) {
      const payload = typeof data === 'string' ? data : JSON.stringify(data);
      write(`${name ? `event: ${name}\n` : ''}data: ${payload}\n\n`);
    },
    raw: write,
    comment: (text) => write(`: ${text}\n\n`),
    end: () => {
      if (!response.destroyed && !response.writableEnded) response.end();
    },
    destroy: () => response.socket?.destroy(),
  };
}

export async function startAiServer(): Promise<AiServer> {
  const scripts = new Map<string, Reply[]>();
  const exchanges: Exchange[] = [];
  const sockets = new Set<Socket>();
  let connectionCount = 0;

  const server: Server = createServer((request, response) => {
    void (async () => {
      const body = await readBody(request);
      let json: unknown;
      try {
        json = body ? JSON.parse(body) : undefined;
      } catch {
        json = undefined;
      }
      const path = (request.url ?? '').split('?')[0] ?? '';
      const exchange: Exchange = {
        method: request.method ?? '',
        path,
        headers: request.headers,
        body,
        json,
        closedEarly: false,
      };
      exchanges.push(exchange);
      const closed = new Promise<void>((resolve) => {
        response.on('close', () => {
          if (!response.writableFinished) {
            exchange.closedEarly = true;
            resolve();
          }
        });
      });
      const reply = scripts.get(path)?.shift();
      if (!reply) {
        response.writeHead(599, { 'content-type': 'application/json' }).end('{"unscripted":true}');
        return;
      }
      const context: ReplyContext = {
        exchange,
        closed,
        sleep,
        json(status, value, headers = {}) {
          response.writeHead(status, { 'content-type': 'application/json', ...headers });
          response.end(JSON.stringify(value));
        },
        text(status, value, headers = {}) {
          response.writeHead(status, headers);
          response.end(value);
        },
        sse(status = 200, headers = {}) {
          response.writeHead(status, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
            ...headers,
          });
          response.flushHeaders();
          return makeSse(response);
        },
      };
      await reply(context);
    })();
  });
  server.on('connection', (socket) => {
    connectionCount += 1;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    script(path, ...replies) {
      scripts.set(path, [...(scripts.get(path) ?? []), ...replies]);
    },
    requests: (path) => (path ? exchanges.filter((e) => e.path === path) : [...exchanges]),
    connections: () => connectionCount,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** A port with nothing listening on it, for tests of an unreachable server. */
export async function closedPort(): Promise<number> {
  const server = await startAiServer();
  const { port } = server;
  await server.close();
  return port;
}
