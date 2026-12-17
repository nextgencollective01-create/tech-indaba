import "dotenv/config";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fetchNextStory, isYearInReview, loadHistory, recordPublished, watchFeeds } from "./ingest/fetch-news.js";
import { engageComments } from "./engage/comments.js";
import { runPipeline } from "./pipeline.js";
import { CHECK_MS, MAX_POSTS_PER_DAY, MIN_GAP_MS, notePublished, postsAllowed, storyIsFresh } from "./schedule/cadence.js";
import { cadenceOf, loadSchedulerState, saveSchedulerState, type SchedulerState } from "./schedule/state.js";
import { pullState, pushState } from "./storage/r2-state.js";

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
    if (!storyIsFresh(story.publishedAt)) {
      stamp(`Post: skipping old story “${story.title}”`);
      await recordPublished(story.url);
      seen.add(story.url);
      story = null;
      continue;
    }
    if (isYearInReview(story.title)) {
      stamp(`Post: skipping a roundup that would read as a title, “${story.title}”`);
      await recordPublished(story.url);
      seen.add(story.url);
      story = null;
      continue;
    }
    break;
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

const CHAIN_LOCK_MS = 12 * 60 * 1000;
const CHAIN_HOLD_MS = 35 * 60 * 1000;
const WATCH_EVERY_MS = 5 * 60 * 1000;

function chainId(): string {
  return process.env.GITHUB_RUN_ID ?? `local-${process.pid}`;
}

/** How long until another post is allowed. Infinity means the daily cap is spent. */
function waitForNextPost(state: SchedulerState, now = Date.now()): number {
  const due = publishingIsDue(state);
  if (due.ok) return 0;
  if (due.reason.startsWith("daily cap")) return Number.POSITIVE_INFINITY;
  if (state.publishPausedUntil) {
    const until = Date.parse(state.publishPausedUntil);
    if (Number.isFinite(until) && until > now) return until - now;
  }
  if (state.lastPostedAt) {
    const remain = MIN_GAP_MS - (now - Date.parse(state.lastPostedAt));
    if (Number.isFinite(remain) && remain > 0) return remain;
  }
  return MIN_GAP_MS;
}

async function claimChain(id: string, follow: string): Promise<boolean> {
  const deadline = Date.now() + 3 * 60 * 1000;
  while (Date.now() < deadline) {
    await pullState();
    const state = await loadSchedulerState();
    const until = state.chainUntil ? Date.parse(state.chainUntil) : 0;
    const active = Boolean(state.chainRunId) && Number.isFinite(until) && until > Date.now() && state.chainRunId !== id;
    if (active && state.chainRunId !== follow) {
      stamp(`Chain: run ${state.chainRunId} is already handling posts`);
      return false;
    }
    if (active) {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      continue;
    }
    await new Promise((resolve) => setTimeout(resolve, 300 + Math.floor(Math.random() * 1_500)));
    await pullState();
    const fresh = await loadSchedulerState();
    const freshUntil = fresh.chainUntil ? Date.parse(fresh.chainUntil) : 0;
    const freshActive =
      Boolean(fresh.chainRunId) && Number.isFinite(freshUntil) && freshUntil > Date.now() && fresh.chainRunId !== id;
    if (freshActive) continue;
    await saveSchedulerState({
      ...fresh,
      chainRunId: id,
      chainUntil: new Date(Date.now() + CHAIN_LOCK_MS).toISOString(),
    });
    await pushState();
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    await pullState();
    const check = await loadSchedulerState();
    if (check.chainRunId === id) return true;
  }
  stamp("Chain: could not take the hand-off");
  return false;
}

async function renewChain(id: string): Promise<void> {
  const state = await loadSchedulerState();
  if (state.chainRunId !== id) return;
  await saveSchedulerState({
    ...state,
    chainUntil: new Date(Date.now() + CHAIN_LOCK_MS).toISOString(),
  });
  await pushState();
}

async function releaseChain(id: string): Promise<void> {
  const state = await loadSchedulerState();
  if (state.chainRunId !== id) return;
  await saveSchedulerState({ ...state, chainRunId: undefined, chainUntil: undefined });
  await pushState();
}

async function dispatchNext(id: string): Promise<void> {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    stamp("Chain: this runner will not start the next one");
    return;
  }
  const response = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/pipeline.yml/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({ ref: "main", inputs: { follow: id } }),
  });
  if (!response.ok) {
    stamp(`Chain: the next run was not queued (${response.status})`);
    return;
  }
  stamp("Chain: next run queued");
}

/** Post if one is due, keep reading the feeds, then start the next runner. */
export async function runSession(follow = ""): Promise<void> {
  const id = chainId();
  const owned = await claimChain(id, follow);
  if (!owned) return;
  try {
    const loaded = await loadSchedulerState();
    await engageComments(loaded).catch((err: Error) => {
      stamp(`Comments failed: ${err.message}`);
    });
    await watchFeeds();
    await publishIfDue();
    await pushState();

    const wait = waitForNextPost(await loadSchedulerState());
    if (!Number.isFinite(wait)) {
      stamp(`Chain: ${MAX_POSTS_PER_DAY} posts today. It starts again after midnight.`);
      return;
    }
    const hold = Math.min(wait < 15_000 ? MIN_GAP_MS : wait, CHAIN_HOLD_MS);
    stamp(`Chain: next post in ${Math.ceil(hold / 60_000)} min`);
    let left = hold;
    while (left > 0) {
      const nap = Math.min(WATCH_EVERY_MS, left);
      await new Promise((resolve) => setTimeout(resolve, nap));
      left -= nap;
      await renewChain(id);
      if (left > 0) await watchFeeds();
    }
    await dispatchNext(id);
  } finally {
    await releaseChain(id);
  }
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
    `Scheduler on. A post every ${MIN_GAP_MS / 60_000} min, ${MAX_POSTS_PER_DAY} a day.`,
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
