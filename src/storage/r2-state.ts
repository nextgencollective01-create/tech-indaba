import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { HISTORY_PATH } from "../ingest/fetch-news.js";
import { STATE_PATH } from "../schedule/state.js";
import { readObject, writeObject } from "./r2-upload.js";

const FILES = [
  { path: HISTORY_PATH, key: "state/published-history.json" },
  { path: STATE_PATH, key: "state/scheduler-state.json" },
] as const;

/** Downloads the posting history and scheduler state so a fresh machine can continue. */
export async function pullState(): Promise<void> {
  for (const file of FILES) {
    const body = await readObject(file.key);
    if (body == null) continue;
    await mkdir(dirname(file.path), { recursive: true });
    await writeFile(file.path, body.endsWith("\n") ? body : `${body}\n`);
  }
}

/** Uploads the posting history and scheduler state after a pass. */
export async function pushState(): Promise<void> {
  for (const file of FILES) {
    let body: string;
    try {
      body = await readFile(file.path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw err;
    }
    await writeObject(file.key, body);
  }
}
