import { fail, ok, type Result } from '../../shared/errors';
import { AppFailure } from './app-failure';
import type { Channel, Contract, Handlers } from '../../shared/ipc';

/** The part of `ipcMain` we use; `E` is Electron's `IpcMainInvokeEvent`. */
export interface IpcMainLike<E> {
  handle(channel: string, listener: (event: E, ...args: unknown[]) => Promise<Result<unknown>>): void;
}

/**
 * The only place that calls `ipcMain.handle`. For every call: check the sender, validate the payload against the
 * contract, run the handler, and return a `Result`. It never throws across IPC and never leaks exception details.
 */
export function registerHandlers<E>(
  ipcMain: IpcMainLike<E>,
  contract: Contract,
  handlers: Handlers,
  isTrustedSender: (event: E) => boolean,
): void {
  for (const channel of Object.keys(contract) as Channel[]) {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isTrustedSender(event)) return fail('forbidden', 'This request is not allowed.');

      const parsed = args.length <= 1 ? contract[channel].request.safeParse(args[0]) : null;
      if (!parsed?.success) return fail('invalid_request', 'The request is not valid.');

      try {
        const handler = handlers[channel] as (request: unknown) => unknown;
        return ok(await handler(parsed.data));
      } catch (error) {
        if (error instanceof AppFailure) return { ok: false, error: error.error };
        // Details stay in the main process: the message may contain user data.
        return fail('internal', 'Something went wrong.');
      }
    });
  }
}
