import "dotenv/config";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fetchNextStory, loadHistory, recordPublished } from "./ingest/fetch-news.js";
import { engageComments } from "./engage/comments.js";
import { runPipeline } from "./pipeline.js";
import { CHECK_MS, MAX_POSTS_PER_DAY, MIN_GAP_MS, notePublished, postsAllowed, storyIsFresh } from "./schedule/cadence.js";
import { cadenceOf, loadSchedulerState, saveSchedulerState, type SchedulerState } from "./schedule/state.js";

const LOCK = resolve(import.meta.dirname, "../output/publish.lock");
const TICK_LIMIT_MS = 12 * 60 * 1000;
const STORY_ATTEMPTS = 2;
const OUTAGE_LIMIT = 3;
const OUTAGE_PAUSE_MS = 60 * 60 * 1000;
const TOKEN_PAUSE_MS = 12 * 60 * 60 * 1000;

function stamp(message: string): void {
  console.log(`${new Date().toISOString()} ${message}`);
}

type FailureKind = "busy" | "token" | "transient" | "drop";

function classifyFailure(message: string): FailureKind {
  if (/already running/i.test(message)) return "busy";
  if (/OAuthException|code 190|Error validating access token|session has expired/i.test(message)) return "token";
  if (/timeout|aborted|fetch failed|network|error 1\b|error 2\b|unknown error|temporarily|rate limit|\b429\b|\b503\b/i.test(message)) {
    return "transient";
  }
  return "drop";
}

function minutesUntil(iso: string): number {
  return Math.max(1, Math.ceil((Date.parse(iso) - Date.now()) / 60_000));
}

export function publishingIsDue(state: SchedulerState): { ok: boolean; reason: string } {
  if (state.publishPausedUntil && Date.parse(state.publishPausedUntil) > Date.now()) {
    return { ok: false, reason: `paused, resumes in ${minutesUntil(state.publishPausedUntil)} min` };
  }
  return postsAllowed(cadenceOf(state));
}

export async function publishIfDue(): Promise<void> {
  const state = await loadSchedulerState();
  if (state.publishPausedUntil && Date.parse(state.publishPausedUntil) > Date.now()) {
    stamp(`Post: paused after repeated errors. Resumes in ${minutesUntil(state.publishPausedUntil)} min.`);
    return;
  }
  if (state.publishPausedUntil) {
    state.publishPausedUntil = undefined;
    state.consecutivePublishFailures = 0;
    await saveSchedulerState(state);
  }

  const gate = postsAllowed(cadenceOf(state));
  if (!gate.ok) {
    stamp(`Post: ${gate.reason}`);
    return;
  }

  const seen = await loadHistory();
  let story = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      story = await fetchNextStory(Promise.resolve(seen));
    } catch (err) {
      stamp(`Post: ${(err as Error).message}`);
      return;
    }
    if (storyIsFresh(story.publishedAt)) break;
    stamp(`Post: skipping old story “${story.title}”`);
    await recordPublished(story.url);
    seen.add(story.url);
    story = null;
  }
  if (!story) {
    stamp("Post: no fresh story");
    return;
  }

  stamp(`Post: publishing “${story.title}”`);
  try {
    const result = await runPipeline();
    const current = await loadSchedulerState();
    const next = notePublished(cadenceOf(current));
    const storyFailures = { ...current.storyFailures };
    delete storyFailures[story.url];
    await saveSchedulerState({
      ...current,
      ...next,
      consecutivePublishFailures: 0,
      publishPausedUntil: undefined,
      storyFailures,
    });
    stamp(`Post: live ${result.mediaId ?? "ok"}`);
  } catch (err) {
    await onPublishFailure(story.url, story.title, (err as Error).message);
  }
}

async function onPublishFailure(url: string, title: string, message: string): Promise<void> {
  const kind = classifyFailure(message);
  const state = await loadSchedulerState();
  if (kind === "busy") {
    stamp(`Post failed: ${message}`);
    return;
  }
  if (kind === "token") {
    const until = new Date(Date.now() + TOKEN_PAUSE_MS).toISOString();
    await saveSchedulerState({ ...state, publishPausedUntil: until });
    stamp("Post: the Instagram login expired. Publishing pauses for 12 hours, then tries again.");
    return;
  }

  const storyFailures = { ...state.storyFailures, [url]: (state.storyFailures[url] ?? 0) + 1 };
  const consecutive = state.consecutivePublishFailures + 1;
  const next: SchedulerState = { ...state, storyFailures, consecutivePublishFailures: consecutive };

  if (kind === "transient" && consecutive >= OUTAGE_LIMIT) {
    next.publishPausedUntil = new Date(Date.now() + OUTAGE_PAUSE_MS).toISOString();
    await saveSchedulerState(next);
    stamp(`Post failed: ${message}`);
    stamp("Post: Instagram is rejecting publishes. Pausing 1 hour, then continuing on its own.");
    return;
  }

  const attempts = storyFailures[url] ?? 1;
  const giveUp = kind === "drop" || attempts >= STORY_ATTEMPTS;
  if (giveUp) {
    delete next.storyFailures[url];
    await saveSchedulerState(next);
    await recordPublished(url);
    stamp(`Post failed: ${message}`);
    stamp(`Post: moved on from “${title}” after ${attempts} failed attempt${attempts === 1 ? "" : "s"}.`);
    return;
  }

  await saveSchedulerState(next);
  stamp(`Post failed (${attempts}/${STORY_ATTEMPTS}): ${message}`);
}

let busy = false;
let busySince = 0;

async function restartHungTick(): Promise<void> {
  stamp("A pass hung. Exiting so it starts clean on its own.");
  await rm(LOCK, { force: true }).catch(() => undefined);
  process.exit(1);
}

async function tick(): Promise<void> {
  if (busy) {
    if (Date.now() - busySince > TICK_LIMIT_MS) await restartHungTick();
    stamp("Tick skipped, previous pass still running");
    return;
  }
  busy = true;
  busySince = Date.now();
  const killer = setTimeout(() => {
    void restartHungTick();
  }, TICK_LIMIT_MS);
  killer.unref?.();
  try {
    const state = await loadSchedulerState();
    await engageComments(state);
  } catch (err) {
    stamp(`Comments failed: ${(err as Error).message}`);
  }
  try {
    await publishIfDue();
  } catch (err) {
    stamp(`Post failed: ${(err as Error).message}`);
  } finally {
    clearTimeout(killer);
    busy = false;
  }
}

const entry = process.argv[1]?.replaceAll("\\", "/") ?? "";
if (entry.endsWith("schedule.ts")) {
  stamp(
    `Scheduler on. Keeps this Mac awake. Check every ${CHECK_MS / 60_000} min, at most one post every ${MIN_GAP_MS / 60_000} min, ${MAX_POSTS_PER_DAY} a day.`,
  );
  process.on("unhandledRejection", (err) => {
    stamp(`Unhandled error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
  process.on("SIGTERM", () => process.exit(0));
  process.on("SIGINT", () => process.exit(0));
  await tick();
  setInterval(() => {
    void tick();
  }, CHECK_MS);
}
