import { z } from 'zod';
import type { Result } from './errors';
import { RendererSettingsPatchSchema, SettingsSchema, type Settings } from './settings';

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
  'settings:get': { request: z.undefined(), response: SettingsSchema },
  'settings:update': { request: RendererSettingsPatchSchema, response: SettingsSchema },
} as const;

/** Events sent from the main process to the page: event name to payload schema. */
export const events = {
  'settings:changed': SettingsSchema,
} as const;

export type Events = typeof events;
export type EventName = keyof Events;
export type EventPayload<N extends EventName> = z.infer<Events[N]>;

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
  settings: {
    get(): Promise<Result<Settings>>;
    update(patch: RequestOf<'settings:update'>): Promise<Result<Settings>>;
    /** Returns the function that stops listening. The listener gets the new settings only, never the Electron event. */
    onChanged(listener: (settings: Settings) => void): () => void;
  };
}
