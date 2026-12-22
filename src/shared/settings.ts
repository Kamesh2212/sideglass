import { z } from 'zod';
import { ProviderIdSchema } from './providers';

const WindowBoundsSchema = z
  .object({
    x: z.number().int(),
    y: z.number().int(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .nullable();

/**
 * One schema per key. They deliberately carry no `.default()`: in Zod 4 a `.partial()` of defaulted schemas would fill
 * the defaults back in, so an update of one key could reset the others. Defaults live in `DEFAULT_SETTINGS`.
 */
export const settingSchemas = {
  alwaysOnTop: z.boolean(),
  shortcut: z.string().min(1).max(64),
  captureProtection: z.boolean(),
  startWithWindows: z.boolean(),
  windowBounds: WindowBoundsSchema,
  /** The provider and model of the last message sent: where the next new chat starts. Written by the main process only. */
  chatTarget: z.strictObject({ provider: ProviderIdSchema, model: z.string().min(1).max(200) }).nullable(),
} as const;

export type Settings = { [K in keyof typeof settingSchemas]: z.infer<(typeof settingSchemas)[K]> };
export type SettingKey = keyof Settings;
export type WindowBounds = NonNullable<Settings['windowBounds']>;

export const SETTING_KEYS = Object.keys(settingSchemas) as SettingKey[];

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  alwaysOnTop: true,
  shortcut: 'Control+Space',
  captureProtection: false,
  startWithWindows: false,
  windowBounds: null,
  chatTarget: null,
});

export const SettingsSchema = z.strictObject(settingSchemas);

const nonEmpty = (patch: Record<string, unknown>) => Object.values(patch).some((v) => v !== undefined);
const NON_EMPTY = { message: 'An update must change at least one setting.' };

/** Update from the main process: any key. Strict (unknown keys rejected) and non-empty. */
export const SettingsPatchSchema = z
  .strictObject({
    alwaysOnTop: settingSchemas.alwaysOnTop.optional(),
    shortcut: settingSchemas.shortcut.optional(),
    captureProtection: settingSchemas.captureProtection.optional(),
    startWithWindows: settingSchemas.startWithWindows.optional(),
    windowBounds: settingSchemas.windowBounds.optional(),
    chatTarget: settingSchemas.chatTarget.optional(),
  })
  .refine(nonEmpty, NON_EMPTY);
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

/**
 * Update from the renderer. `windowBounds` and `chatTarget` are written only by the main process. `shortcut` and `captureProtection`
 * can fail to apply, so each has its own channel (`shortcut:change`, and `capture:set-enabled` in issue 04).
 */
export const RendererSettingsPatchSchema = z
  .strictObject({
    alwaysOnTop: settingSchemas.alwaysOnTop.optional(),
    startWithWindows: settingSchemas.startWithWindows.optional(),
  })
  .refine(nonEmpty, NON_EMPTY);
export type RendererSettingsPatch = z.infer<typeof RendererSettingsPatchSchema>;
