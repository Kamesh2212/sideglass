import { z } from 'zod';

/** What the Squirrel uninstaller does with the data folder (issue 22). Keeping it is the default. */
export const UNINSTALL_POLICIES = ['keep', 'delete'] as const;
export const UninstallPolicySchema = z.enum(UNINSTALL_POLICIES);
export type UninstallPolicy = z.infer<typeof UninstallPolicySchema>;

export const UninstallSetRequestSchema = z.strictObject({ policy: UninstallPolicySchema });
