import { z } from 'zod';
import { ERROR_CODES } from './errors';
import { ProviderIdSchema } from './providers';
import { ImageIdSchema } from './screen';

/** `regenerate`, `shorter`, `longer` and `followup` link to the answer they came from (`parentId`). */
export const ANSWER_KINDS = ['answer', 'shorter', 'longer', 'followup', 'regenerate'] as const;
export const AnswerKindSchema = z.enum(ANSWER_KINDS);
export type AnswerKind = z.infer<typeof AnswerKindSchema>;

export const REFINE_KINDS = ['regenerate', 'shorter', 'longer', 'followup'] as const;
export const RefineKindSchema = z.enum(REFINE_KINDS);
export type RefineKind = z.infer<typeof RefineKindSchema>;

export const ANSWER_STATUSES = ['streaming', 'complete', 'stopped', 'failed'] as const;
export const AnswerStatusSchema = z.enum(ANSWER_STATUSES);
export type AnswerStatus = z.infer<typeof AnswerStatusSchema>;

export const MAX_QUESTION_LENGTH = 2_000;
export const MAX_FOLLOW_UP_LENGTH = 2_000;

/** `content` and `question` are null, and `unreadable` true, when the stored text cannot be decrypted. */
export const AnswerResponseSchema = z.strictObject({
  id: z.string(),
  sessionId: z.string(),
  /** The detected question this answers (and the thread of it belongs to), or null for a typed question. */
  eventId: z.string().nullable(),
  parentId: z.string().nullable(),
  kind: AnswerKindSchema,
  /** What this response answers: the detected or typed question, or the follow-up text. */
  question: z.string().nullable(),
  content: z.string().nullable(),
  unreadable: z.boolean(),
  status: AnswerStatusSchema,
  provider: ProviderIdSchema.nullable(),
  model: z.string().nullable(),
  /** `answer@2`: the template and its version. */
  promptVersion: z.string(),
  /** The mode the answer was made with (issue 17), or null for an answer made before modes. */
  modeId: z.string().nullable(),
  /** The ids of the knowledge items whose excerpts went into the request (issue 20), in marker order. */
  knowledgeRefs: z.array(z.string()),
  errorCode: z.enum(ERROR_CODES).nullable(),
  firstTokenMs: z.number().int().nullable(),
  totalMs: z.number().int().nullable(),
  inputTokens: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
  createdAt: z.number().int(),
});
export type AnswerResponse = z.infer<typeof AnswerResponseSchema>;

const IdSchema = z.string().min(1).max(100);

/** A detected question (`eventId`), or a typed one (`question`). Exactly one of them. */
export const AnswersStartRequestSchema = z
  .strictObject({
    sessionId: IdSchema,
    eventId: IdSchema.optional(),
    question: z
      .string()
      .max(MAX_QUESTION_LENGTH * 2)
      .optional(),
    /** An image held by the main process (issue 18), for a typed question only. Used once. */
    imageId: ImageIdSchema.optional(),
  })
  .refine((r) => (r.eventId === undefined) !== (r.question === undefined), {
    message: 'Give either a detected question or a typed one.',
  })
  .refine((r) => r.imageId === undefined || r.question !== undefined, {
    message: 'An image goes with a typed question.',
  });
export type AnswersStartRequest = z.infer<typeof AnswersStartRequestSchema>;

export const AnswersRefineRequestSchema = z
  .strictObject({
    responseId: IdSchema,
    kind: RefineKindSchema,
    text: z
      .string()
      .max(MAX_FOLLOW_UP_LENGTH * 2)
      .optional(),
  })
  .refine((r) => (r.kind === 'followup') === (r.text !== undefined), {
    message: 'A follow-up needs text; the other kinds take none.',
  });
export type AnswersRefineRequest = z.infer<typeof AnswersRefineRequestSchema>;

export const AnswersSessionRequestSchema = z.strictObject({ sessionId: IdSchema });

export const AnswerStartedEventSchema = z.strictObject({ response: AnswerResponseSchema });
export const AnswerDeltaEventSchema = z.strictObject({
  sessionId: z.string(),
  responseId: z.string(),
  /** The length of the text before this delta. A page whose text has another length reloads the list. */
  offset: z.number().int().nonnegative(),
  text: z.string(),
});
export type AnswerDeltaEvent = z.infer<typeof AnswerDeltaEventSchema>;
export const AnswerFinishedEventSchema = z.strictObject({ response: AnswerResponseSchema });

/** The labels of the kinds, for the card. */
export const ANSWER_KIND_LABELS: Record<AnswerKind, string> = {
  answer: 'Suggested answer',
  shorter: 'Shorter',
  longer: 'Longer',
  followup: 'Follow-up',
  regenerate: 'New answer',
};
