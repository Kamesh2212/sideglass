import { z } from 'zod';

/** Exactly the event types of the plan. */
export const EVENT_TYPES = [
  'direct_question',
  'follow_up_question',
  'technical_question',
  'coding_question',
  'system_design_question',
  'clarification_request',
  'objection',
  'decision',
  'action_item',
  'important_statement',
  'unknown',
] as const;
export const EventTypeSchema = z.enum(EVENT_TYPES);
export type EventType = z.infer<typeof EventTypeSchema>;

/** The types shown by default: every question type, and clarification requests. */
export const DEFAULT_SURFACED_TYPES: readonly EventType[] = [
  'direct_question',
  'follow_up_question',
  'technical_question',
  'coding_question',
  'system_design_question',
  'clarification_request',
];
export const DEFAULT_MIN_CONFIDENCE = 0.6;

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  direct_question: 'Question',
  follow_up_question: 'Follow-up question',
  technical_question: 'Technical question',
  coding_question: 'Coding question',
  system_design_question: 'System design question',
  clarification_request: 'Clarification request',
  objection: 'Objection',
  decision: 'Decision',
  action_item: 'Action item',
  important_statement: 'Important statement',
  unknown: 'Other',
};

export const EVENT_STATUSES = ['new', 'answered', 'dismissed'] as const;
export const EventStatusSchema = z.enum(EVENT_STATUSES);
export type EventStatus = z.infer<typeof EventStatusSchema>;

/** `question` is null, and `unreadable` true, when the stored text cannot be decrypted. */
export const DetectedEventSchema = z.strictObject({
  id: z.string(),
  sessionId: z.string(),
  type: EventTypeSchema,
  question: z.string().nullable(),
  unreadable: z.boolean(),
  confidence: z.number().min(0).max(1),
  seqStart: z.number().int(),
  seqEnd: z.number().int(),
  status: EventStatusSchema,
  createdAt: z.number().int(),
});
export type DetectedEvent = z.infer<typeof DetectedEventSchema>;

export const NewDetectedEventSchema = z.strictObject({
  type: EventTypeSchema,
  question: z.string().min(1).max(2_000),
  confidence: z.number().min(0).max(1),
  seqStart: z.number().int().nonnegative(),
  seqEnd: z.number().int().nonnegative(),
  dedupKey: z.string().min(1).max(200),
});
export type NewDetectedEvent = z.infer<typeof NewDetectedEventSchema>;

/** What the detection service reads from the settings on every segment. */
export interface DetectionSettings {
  enabled: boolean;
  types: readonly EventType[];
  minConfidence: number;
}
