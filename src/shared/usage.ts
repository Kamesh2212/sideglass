import { z } from 'zod';

/** Issue 22: token and latency totals. Numbers and model ids only; never money (prices change). */
export const UsageModelSchema = z.strictObject({
  provider: z.string().max(40),
  model: z.string().max(200),
  requests: z.number().int().min(0),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  medianFirstTokenMs: z.number().int().min(0).nullable(),
});
export type UsageModel = z.infer<typeof UsageModelSchema>;

export const UsageWindowSchema = z.strictObject({
  days: z.number().int().min(1),
  models: z.array(UsageModelSchema).max(200),
  sessions: z.strictObject({
    count: z.number().int().min(0),
    minutes: z.number().int().min(0),
    /** The slowest session's p95 of "speech ended" to "final text arrived". */
    transcriptionP95Ms: z.number().int().min(0).nullable(),
  }),
});
export type UsageWindow = z.infer<typeof UsageWindowSchema>;

export const UsageReportSchema = z.strictObject({ last7: UsageWindowSchema, last30: UsageWindowSchema });
export type UsageReport = z.infer<typeof UsageReportSchema>;
