import { isLive } from './queries';
import type { Session } from './types';

/**
 * How many recent sessions, subagents included, are fetched to find the live ones. The rail badge and Pulse ask for
 * the same page, so they share one request and always agree.
 */
export const LIVE_SCAN = 60;

/**
 * Top-level sessions that are working now: live themselves, or running a live subagent. Subagents are never listed on
 * their own. Newest activity first.
 */
export function liveSessions(sessions: ReadonlyArray<Session>, now: number = Date.now()): Session[] {
  const liveChild = new Map<string, number>();
  for (const s of sessions) {
    if (s.relation === 'subagent' && s.parent_id && isLive(s, now)) {
      liveChild.set(s.parent_id, Math.max(liveChild.get(s.parent_id) ?? 0, s.last_at));
    }
  }
  const activity = (s: Session): number => Math.max(s.last_at, liveChild.get(s.id) ?? 0);
  return sessions
    .filter((s) => s.relation !== 'subagent' && (isLive(s, now) || liveChild.has(s.id)))
    .sort((a, b) => activity(b) - activity(a));
}
