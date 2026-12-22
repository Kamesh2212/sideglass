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
