import "dotenv/config";
import { appendFile } from "node:fs/promises";
import { engageComments } from "./engage/comments.js";
import { watchFeeds } from "./ingest/fetch-news.js";
import { publishIfDue, publishingIsDue, runSession } from "./schedule.js";
import { loadSchedulerState } from "./schedule/state.js";
import { pullState, pushState } from "./storage/r2-state.js";

const gate = process.argv.includes("--gate");
const session = process.argv.includes("--session");

await pullState();
try {
  if (session) {
    await runSession(process.env.CHAIN_FOLLOW ?? "");
  } else if (gate) {
    const loaded = await loadSchedulerState();
    await Promise.all([
      engageComments(loaded).catch((err: Error) => {
        console.log(`Comments failed: ${err.message}`);
      }),
      watchFeeds(),
    ]);
    const due = publishingIsDue(await loadSchedulerState());
    console.log(due.ok ? "due=yes" : `due=no (${due.reason})`);
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(process.env.GITHUB_OUTPUT, `due=${due.ok ? "yes" : "no"}\n`);
    }
  } else {
    await publishIfDue();
  }
} finally {
  await pushState();
}
