// The parser process (issue 20). Started by `knowledge-process.ts` with `utilityProcess`, one per PDF or DOCX file.
// It reads one request, answers once and ends. It never logs, and an error carries no text.
import { extract } from '../services/knowledge/extractors';
import type { ParseReply, ParseRequest } from '../services/knowledge/parser-host';

const port = process.parentPort;

function reply(message: ParseReply): void {
  port.postMessage(message);
  // Give the message a moment to leave, then end: the host kills the process anyway.
  setTimeout(() => process.exit(0), 50);
}

port.once('message', (event) => {
  const request = event.data as ParseRequest;
  extract(request.kind, request.data).then(
    (text) => reply({ ok: true, text }),
    () => reply({ ok: false }),
  );
});
