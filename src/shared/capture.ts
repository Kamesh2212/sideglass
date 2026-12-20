import { z } from 'zod';

export const SelfTestResultSchema = z.enum(['hidden', 'visible', 'inconclusive']);
export type SelfTestResult = z.infer<typeof SelfTestResultSchema>;

export const CaptureSupportSchema = z.enum(['excluded', 'black-box', 'unsupported']);
export type CaptureSupport = z.infer<typeof CaptureSupportSchema>;

export const CaptureStatusSchema = z.strictObject({
  /** The stored setting. */
  requested: z.boolean(),
  /** Read back from the window at the moment of the call. */
  active: z.boolean(),
  support: CaptureSupportSchema,
  lastSelfTest: z.strictObject({ result: SelfTestResultSchema, protection: z.boolean(), at: z.number() }).nullable(),
});
export type CaptureStatus = z.infer<typeof CaptureStatusSchema>;
