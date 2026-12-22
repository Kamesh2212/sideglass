import { z } from 'zod';

/** The built-in modes are seeded by migration 8 with these ids. `general` is the default. */
export const BUILTIN_MODE_IDS = ['general', 'technical', 'coding', 'system_design', 'study'] as const;
export const DEFAULT_MODE_ID = 'general';

export const MODE_DETAILS = ['brief', 'balanced', 'detailed'] as const;
export const MODE_TONES = ['natural', 'professional', 'technical'] as const;
export const MODE_LAYOUTS = ['general', 'coding', 'system_design', 'debugging'] as const;
export const ModeDetailSchema = z.enum(MODE_DETAILS);
export const ModeToneSchema = z.enum(MODE_TONES);
export const ModeLayoutSchema = z.enum(MODE_LAYOUTS);
export type ModeDetail = z.infer<typeof ModeDetailSchema>;
export type ModeTone = z.infer<typeof ModeToneSchema>;
export type ModeLayout = z.infer<typeof ModeLayoutSchema>;

/** The languages the picker offers. A mode with `language: null` leaves the choice to the model. */
export const MODE_LANGUAGES = [
  'Python',
  'JavaScript',
  'TypeScript',
  'Java',
  'C++',
  'C#',
  'Go',
  'Rust',
  'Kotlin',
  'Swift',
  'SQL',
] as const;
export const ModeLanguageSchema = z.enum(MODE_LANGUAGES);

export const MAX_MODE_NAME_LENGTH = 60;
export const MAX_MODE_DESCRIPTION_LENGTH = 200;
export const MAX_MODE_INSTRUCTIONS_LENGTH = 4_000;

export const LAYOUT_LABELS: Record<ModeLayout, string> = {
  general: 'General',
  coding: 'Coding',
  system_design: 'System design',
  debugging: 'Debugging',
};

const IdSchema = z.string().min(1).max(100);

/** What a user may set on a custom mode. Built-ins have the same fields but cannot be changed. */
export const ModeInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(MAX_MODE_NAME_LENGTH),
  description: z.string().trim().max(MAX_MODE_DESCRIPTION_LENGTH),
  instructions: z.string().max(MAX_MODE_INSTRUCTIONS_LENGTH),
  detail: ModeDetailSchema,
  tone: ModeToneSchema,
  layout: ModeLayoutSchema,
  language: ModeLanguageSchema.nullable(),
  hintOnly: z.boolean(),
  /** Add excerpts of the user's knowledge base to answers and chat (issue 20). Off until the user turns it on. */
  useKnowledge: z.boolean(),
});
export type ModeInput = z.infer<typeof ModeInputSchema>;

export const ModeSchema = ModeInputSchema.extend({
  id: IdSchema,
  isBuiltin: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Mode = z.infer<typeof ModeSchema>;

export const ModesUpdateRequestSchema = ModeInputSchema.extend({ id: IdSchema });
export type ModesUpdateRequest = z.infer<typeof ModesUpdateRequestSchema>;
/** The one thing a built-in mode lets the user change. */
export const ModesSetKnowledgeRequestSchema = z.strictObject({ id: IdSchema, useKnowledge: z.boolean() });
export const ModesIdRequestSchema = z.strictObject({ id: IdSchema });
