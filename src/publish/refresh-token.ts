import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";

const ENV_PATH = resolve(process.cwd(), ".env");
const version = process.env.GRAPH_API_VERSION?.trim() || "v26.0";
const current = process.env.IG_ACCESS_TOKEN?.trim() ?? "";

const Exchange = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.number().optional(),
});
const GraphError = z.object({
  error: z.object({ message: z.string(), type: z.string().optional(), code: z.number().optional() }),
});

if (!current) {
  console.error("IG_ACCESS_TOKEN is not set in .env");
  process.exit(1);
}

const rl = createInterface({ input, output });
const appId = (await rl.question("META_APP_ID: ")).trim();
const appSecret = (await rl.question("META_APP_SECRET (not saved): ")).trim();
rl.close();

if (!appId || !appSecret) {
  console.error("META_APP_ID and META_APP_SECRET are both required. Nothing was written.");
  process.exit(1);
}

const url = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
url.searchParams.set("grant_type", "fb_exchange_token");
url.searchParams.set("client_id", appId);
url.searchParams.set("client_secret", appSecret);
url.searchParams.set("fb_exchange_token", current);

const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
const body: unknown = await response.json().catch(() => null);
const error = GraphError.safeParse(body);
if (error.success) {
  const e = error.data.error;
  console.error(`Exchange failed: ${e.type ?? "error"} ${e.code ?? ""} ${e.message}`.replace(/\s+/g, " ").trim());
  process.exit(1);
}
const parsed = Exchange.safeParse(body);
if (!response.ok || !parsed.success) {
  console.error(`Exchange failed: HTTP ${response.status}`);
  process.exit(1);
}

const env = await readFile(ENV_PATH, "utf8");
if (!/^IG_ACCESS_TOKEN=.*$/m.test(env)) {
  console.error("IG_ACCESS_TOKEN line is missing from .env. Nothing was written.");
  process.exit(1);
}
const next = env.replace(/^IG_ACCESS_TOKEN=.*$/m, `IG_ACCESS_TOKEN=${parsed.data.access_token}`);
await writeFile(ENV_PATH, next.endsWith("\n") ? next : `${next}\n`);

const days = parsed.data.expires_in ? Math.round(parsed.data.expires_in / 86_400) : null;
console.log(
  days
    ? `Updated IG_ACCESS_TOKEN. Meta says it expires in about ${days} days.`
    : "Updated IG_ACCESS_TOKEN. Meta did not say when it expires.",
);
console.log("META_APP_ID and META_APP_SECRET were not saved.");
