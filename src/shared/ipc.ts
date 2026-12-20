import { z } from 'zod';
import type { Result } from './errors';

export const AppInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  electron: z.string(),
  windowsBuild: z.number().int().nonnegative(),
});
export type AppInfo = z.infer<typeof AppInfoSchema>;

/**
 * Every IPC channel, defined once: its Zod request schema and its response schema (used for the type).
 * Handlers, preload and renderer all derive their types from this object.
 */
export const contract = {
  'app:info': { request: z.undefined(), response: AppInfoSchema },
} as const;

export type Contract = typeof contract;
export type Channel = keyof Contract;
export type RequestOf<C extends Channel> = z.infer<Contract[C]['request']>;
export type ResponseOf<C extends Channel> = z.infer<Contract[C]['response']>;

export type Handlers = {
  [C in Channel]: (request: RequestOf<C>) => ResponseOf<C> | Promise<ResponseOf<C>>;
};

/** The object the preload exposes as `window.sideglass`. Named functions only. */
export interface SideglassApi {
  app: {
    info(): Promise<Result<ResponseOf<'app:info'>>>;
  };
}
