import { utilityProcess } from 'electron';
import { createParserHost, type ParseBytes, type WorkerHandle } from '../services/knowledge/parser-host';

/** The parser process as a `WorkerHandle`. `workerPath` is the built `knowledge-worker.js` next to `main.js`. */
export function createKnowledgeParser(workerPath: string): ParseBytes {
  return createParserHost({
    spawn(): WorkerHandle {
      const child = utilityProcess.fork(workerPath, [], { serviceName: 'sideglass-parser', stdio: 'ignore' });
      return {
        send: (request) => child.postMessage(request),
        onMessage: (listener) => child.on('message', (reply) => listener(reply)),
        onExit: (listener) => child.on('exit', listener),
        kill: () => void child.kill(),
      };
    },
  });
}
