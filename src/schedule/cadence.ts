/** How often the scheduler wakes up. */
export const CHECK_MS = 30 * 60 * 1000;
/** Minimum time between live posts. Instagram allows 50 API posts a day, so this stays under that. */
export const MIN_GAP_MS = 30 * 60 * 1000;
/** Stories from the last three days. Older unseen items are marked seen and skipped. */
export const MAX_STORY_AGE_MS = 72 * 60 * 60 * 1000;
export const MAX_POSTS_PER_DAY = 40;
const ZONE = "Africa/Johannesburg";

export interface CadenceState {
  lastPostedAt?: string;
  day?: string;
  postsToday?: number;
}

export function dayKey(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function postsAllowed(state: CadenceState, now = new Date()): { ok: boolean; reason: string } {
  const day = dayKey(now);
  const count = state.day === day ? (state.postsToday ?? 0) : 0;
  if (count >= MAX_POSTS_PER_DAY) return { ok: false, reason: `daily cap of ${MAX_POSTS_PER_DAY} reached` };
  if (state.lastPostedAt) {
    const gap = now.getTime() - Date.parse(state.lastPostedAt);
    if (Number.isFinite(gap) && gap < MIN_GAP_MS) {
      const wait = Math.ceil((MIN_GAP_MS - gap) / 60_000);
      return { ok: false, reason: `next post in ${wait} min` };
    }
  }
  return { ok: true, reason: "ready" };
}

export function storyIsFresh(publishedAt: string, now = Date.now()): boolean {
  const published = Date.parse(publishedAt);
  if (Number.isNaN(published)) return true;
  return now - published <= MAX_STORY_AGE_MS;
}

export function notePublished(state: CadenceState, now = new Date()): CadenceState {
  const day = dayKey(now);
  const count = state.day === day ? (state.postsToday ?? 0) : 0;
  return { ...state, lastPostedAt: now.toISOString(), day, postsToday: count + 1 };
}
