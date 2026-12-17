import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import type { CadenceState } from "./cadence.js";

const ROOT = resolve(import.meta.dirname, "../..");
export const STATE_PATH = resolve(ROOT, "output/scheduler-state.json");

const FileState = z.object({
  lastPostedAt: z.string().optional(),
  day: z.string().optional(),
  postsToday: z.number().optional(),
  likedCommentIds: z.array(z.string()).default([]),
  likesBlockedUntil: z.string().optional(),
  /** How many times in a row a publish has failed. Resets after a live post. */
  consecutivePublishFailures: z.number().default(0),
  /** Per-story failure counts, so one bad story does not stall the page. */
  storyFailures: z.record(z.string(), z.number()).default({}),
  /** While this is in the future, publishing waits and then resumes on its own. */
  publishPausedUntil: z.string().optional(),
  /** GitHub run that is currently carrying the posting chain. */
  chainRunId: z.string().optional(),
  /** When that claim expires if the run dies. */
  chainUntil: z.string().optional(),
});
export type SchedulerState = z.infer<typeof FileState>;

export async function loadSchedulerState(): Promise<SchedulerState> {
  try {
    return FileState.parse(JSON.parse(await readFile(STATE_PATH, "utf8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { likedCommentIds: [], consecutivePublishFailures: 0, storyFailures: {} };
    }
    throw err;
  }
}

export async function saveSchedulerState(state: SchedulerState): Promise<void> {
  await mkdir(resolve(ROOT, "output"), { recursive: true });
  const likedCommentIds = state.likedCommentIds.slice(-2000);
  await writeFile(STATE_PATH, `${JSON.stringify({ ...state, likedCommentIds }, null, 2)}\n`);
}

export function cadenceOf(state: SchedulerState): CadenceState {
  return { lastPostedAt: state.lastPostedAt, day: state.day, postsToday: state.postsToday };
}
