import { z } from 'zod';

/** The colours in use. The setting also has `system`, which becomes one of these. */
export const ResolvedThemeSchema = z.enum(['dark', 'light']);
export type ResolvedTheme = z.infer<typeof ResolvedThemeSchema>;
