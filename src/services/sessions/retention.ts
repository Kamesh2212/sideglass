import type { SessionRepository } from '../storage/session-repository';

export const DAY_MS = 86_400_000;

/**
 * Deletes finished sessions that ended more than `days` days ago. `days` 0 keeps everything. Needs no key, so it also
 * runs while the history is locked. Returns how many sessions were deleted.
 */
export function purgeExpiredSessions(
  repo: Pick<SessionRepository, 'purgeEndedBefore'>,
  days: number,
  now: number,
): number {
  if (!Number.isFinite(days) || days <= 0) return 0;
  return repo.purgeEndedBefore(now - days * DAY_MS);
}
