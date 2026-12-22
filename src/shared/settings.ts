import { z } from 'zod';
import { DEFAULT_MODE_ID } from './modes';
import { DEFAULT_MIN_CONFIDENCE, DEFAULT_SURFACED_TYPES, EventTypeSchema } from './detection';
import { ProviderIdSchema } from './providers';
import { RetentionDaysSchema } from './sessions';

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
export const MIN_OPACITY = 30;
export const MAX_OPACITY = 100;

/** Rounds to a whole percent and keeps it in 30..100, so the text stays readable. Not a number counts as 100. */
export function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return MAX_OPACITY;
  return Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, Math.round(value)));
}

/** Issue 21: `system` follows Windows. */
export const THEMES = ['system', 'dark', 'light'] as const;
export const ThemeSchema = z.enum(THEMES);
export type Theme = z.infer<typeof ThemeSchema>;

export const MIN_CONTEXT_SECONDS = 30;
export const MAX_CONTEXT_SECONDS = 180;
export const DEFAULT_CONTEXT_SECONDS = 60;

const shortcutText = z.string().min(1).max(64);

export const settingSchemas = {
  alwaysOnTop: z.boolean(),
  /** The show/hide shortcut (`toggleWindow`). The other shortcuts below have their own keys. */
  shortcut: shortcutText,
  clickThroughShortcut: shortcutText,
  moveUpShortcut: shortcutText,
  moveDownShortcut: shortcutText,
  moveLeftShortcut: shortcutText,
  moveRightShortcut: shortcutText,
  scrollUpShortcut: shortcutText,
  scrollDownShortcut: shortcutText,
  /** Window opacity in percent. Click-through is deliberately not a setting: it is always off at start. */
  opacity: z.number().int().min(MIN_OPACITY).max(MAX_OPACITY),
  /** Shrink the window to a bar until there is something to show. The saved bounds keep the full size. */
  compactMode: z.boolean(),
  captureProtection: z.boolean(),
  startWithWindows: z.boolean(),
  windowBounds: WindowBoundsSchema,
  /** The provider and model of the last message sent: where the next new chat starts. Written by the main process only. */
  chatTarget: z.strictObject({ provider: ProviderIdSchema, model: z.string().min(1).max(200) }).nullable(),
  /** Listening sessions (issue 14): which sources a new session uses. At least one must be on to start. */
  listenMicrophone: z.boolean(),
  listenSystemAudio: z.boolean(),
  /** The chosen microphone; null is the system default. */
  microphoneDeviceId: z.string().min(1).max(512).nullable(),
  /** Sessions that ended more than this many days ago are deleted at start-up. 0 keeps everything. */
  transcriptRetentionDays: RetentionDaysSchema,
  /** Question detection (issue 15). Off by default: nothing is sent to a model until the user turns it on. */
  detectionEnabled: z.boolean(),
  /** The event types that produce a card. */
  detectionTypes: z.array(EventTypeSchema).max(20),
  /** Results under this confidence are dropped. */
  detectionMinConfidence: z.number().min(0).max(1),
  /** The model for stage B. Null means automatic: the small model of the provider the chat uses. */
  detectionModel: z.strictObject({ provider: ProviderIdSchema, model: z.string().min(1).max(200) }).nullable(),
  /** Live answers (issue 16). Only takes effect while detection is on: an accepted question then starts an answer. */
  autoAnswer: z.boolean(),
  /** How many seconds of transcript before a question go into the model's context. */
  contextSeconds: z.number().int().min(MIN_CONTEXT_SECONDS).max(MAX_CONTEXT_SECONDS),
  /** The mode (issue 17) that shapes live answers and chat. An id that no longer exists counts as the default mode. */
  selectedModeId: z.string().min(1).max(100),
  /** Screen context (issue 18): screenshots and image upload. Off by default; nothing is captured while it is off. */
  screenContext: z.boolean(),
  /** The shortcut that captures the screen under the window and opens the preview. */
  askScreenShortcut: shortcutText,
  /** Meeting notes (issue 19): write the notes when the user stops a session. Off by default: nothing is sent unasked. */
  summarizeOnStop: z.boolean(),
  /** The colours of the window (issue 21). */
  theme: ThemeSchema,
  /** Opt-in local crash reports (issue 22): one line with area, error name, code and version in the log folder. */
  crashReports: z.boolean(),
  /** Automatic updates (issue 24): check GitHub Releases through Squirrel. Off until the user turns it on. */
  autoUpdate: z.boolean(),
} as const;

export type Settings = { [K in keyof typeof settingSchemas]: z.infer<(typeof settingSchemas)[K]> };
export type SettingKey = keyof Settings;
export type WindowBounds = NonNullable<Settings['windowBounds']>;

export const SETTING_KEYS = Object.keys(settingSchemas) as SettingKey[];

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  alwaysOnTop: true,
  shortcut: 'Control+Space',
  clickThroughShortcut: 'Control+Shift+Space',
  moveUpShortcut: 'Control+Alt+Up',
  moveDownShortcut: 'Control+Alt+Down',
  moveLeftShortcut: 'Control+Alt+Left',
  moveRightShortcut: 'Control+Alt+Right',
  scrollUpShortcut: 'Control+Alt+PageUp',
  scrollDownShortcut: 'Control+Alt+PageDown',
  opacity: 100,
  compactMode: false,
  captureProtection: false,
  startWithWindows: false,
  windowBounds: null,
  chatTarget: null,
  listenMicrophone: true,
  listenSystemAudio: true,
  microphoneDeviceId: null,
  transcriptRetentionDays: 0,
  detectionEnabled: false,
  detectionTypes: [...DEFAULT_SURFACED_TYPES],
  detectionMinConfidence: DEFAULT_MIN_CONFIDENCE,
  detectionModel: null,
  autoAnswer: false,
  contextSeconds: DEFAULT_CONTEXT_SECONDS,
  selectedModeId: DEFAULT_MODE_ID,
  screenContext: false,
  askScreenShortcut: 'Control+Alt+S',
  summarizeOnStop: false,
  theme: 'system',
  crashReports: false,
  autoUpdate: false,
});

export const SettingsSchema = z.strictObject(settingSchemas);

const nonEmpty = (patch: Record<string, unknown>) => Object.values(patch).some((v) => v !== undefined);
const NON_EMPTY = { message: 'An update must change at least one setting.' };

/** Update from the main process: any key. Strict (unknown keys rejected) and non-empty. */
export const SettingsPatchSchema = z
  .strictObject({
    alwaysOnTop: settingSchemas.alwaysOnTop.optional(),
    shortcut: settingSchemas.shortcut.optional(),
    clickThroughShortcut: settingSchemas.clickThroughShortcut.optional(),
    moveUpShortcut: settingSchemas.moveUpShortcut.optional(),
    moveDownShortcut: settingSchemas.moveDownShortcut.optional(),
    moveLeftShortcut: settingSchemas.moveLeftShortcut.optional(),
    moveRightShortcut: settingSchemas.moveRightShortcut.optional(),
    scrollUpShortcut: settingSchemas.scrollUpShortcut.optional(),
    scrollDownShortcut: settingSchemas.scrollDownShortcut.optional(),
    opacity: settingSchemas.opacity.optional(),
    compactMode: settingSchemas.compactMode.optional(),
    captureProtection: settingSchemas.captureProtection.optional(),
    startWithWindows: settingSchemas.startWithWindows.optional(),
    windowBounds: settingSchemas.windowBounds.optional(),
    chatTarget: settingSchemas.chatTarget.optional(),
    listenMicrophone: settingSchemas.listenMicrophone.optional(),
    listenSystemAudio: settingSchemas.listenSystemAudio.optional(),
    microphoneDeviceId: settingSchemas.microphoneDeviceId.optional(),
    transcriptRetentionDays: settingSchemas.transcriptRetentionDays.optional(),
    detectionEnabled: settingSchemas.detectionEnabled.optional(),
    detectionTypes: settingSchemas.detectionTypes.optional(),
    detectionMinConfidence: settingSchemas.detectionMinConfidence.optional(),
    detectionModel: settingSchemas.detectionModel.optional(),
    autoAnswer: settingSchemas.autoAnswer.optional(),
    contextSeconds: settingSchemas.contextSeconds.optional(),
    selectedModeId: settingSchemas.selectedModeId.optional(),
    screenContext: settingSchemas.screenContext.optional(),
    summarizeOnStop: settingSchemas.summarizeOnStop.optional(),
    theme: settingSchemas.theme.optional(),
    crashReports: settingSchemas.crashReports.optional(),
    autoUpdate: settingSchemas.autoUpdate.optional(),
    askScreenShortcut: settingSchemas.askScreenShortcut.optional(),
  })
  .refine(nonEmpty, NON_EMPTY);
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

/**
 * Update from the renderer. `windowBounds` and `chatTarget` are written only by the main process. Every shortcut and `captureProtection`
 * can fail to apply, so each has its own channel (`shortcut:change`, and `capture:set-enabled` in issue 04).
 */
export const RendererSettingsPatchSchema = z
  .strictObject({
    alwaysOnTop: settingSchemas.alwaysOnTop.optional(),
    startWithWindows: settingSchemas.startWithWindows.optional(),
    /** Any number is accepted and clamped to 30..100, so a slider can never put the window out of sight. */
    opacity: z.number().transform(clampOpacity).optional(),
    compactMode: settingSchemas.compactMode.optional(),
    listenMicrophone: settingSchemas.listenMicrophone.optional(),
    listenSystemAudio: settingSchemas.listenSystemAudio.optional(),
    microphoneDeviceId: settingSchemas.microphoneDeviceId.optional(),
    transcriptRetentionDays: settingSchemas.transcriptRetentionDays.optional(),
    detectionEnabled: settingSchemas.detectionEnabled.optional(),
    detectionTypes: settingSchemas.detectionTypes.optional(),
    detectionMinConfidence: settingSchemas.detectionMinConfidence.optional(),
    detectionModel: settingSchemas.detectionModel.optional(),
    autoAnswer: settingSchemas.autoAnswer.optional(),
    contextSeconds: settingSchemas.contextSeconds.optional(),
    selectedModeId: settingSchemas.selectedModeId.optional(),
    screenContext: settingSchemas.screenContext.optional(),
    summarizeOnStop: settingSchemas.summarizeOnStop.optional(),
    theme: settingSchemas.theme.optional(),
    crashReports: settingSchemas.crashReports.optional(),
    autoUpdate: settingSchemas.autoUpdate.optional(),
  })
  .refine(nonEmpty, NON_EMPTY);
export type RendererSettingsPatch = z.infer<typeof RendererSettingsPatchSchema>;
