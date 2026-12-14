import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const ENV_PATH = resolve(process.cwd(), ".env");

/** Never prompted and never rewritten. */
const PROTECTED = ["IG_ACCESS_TOKEN", "IG_USER_ID"] as const;

const PROMPTS: { key: string; hint: string; secret?: boolean }[] = [
  { key: "R2_ACCOUNT_ID", hint: "32-character Cloudflare account id, from the R2 overview sidebar" },
  { key: "R2_ACCESS_KEY_ID", hint: "Access Key ID from the R2 API token you just created", secret: true },
  { key: "R2_SECRET_ACCESS_KEY", hint: "Secret Access Key. Cloudflare shows this once.", secret: true },
  { key: "R2_BUCKET_NAME", hint: "press Enter to keep tech-indaba-assets" },
  { key: "R2_PUBLIC_BASE_URL", hint: "https://pub-….r2.dev with no trailing slash" },
  { key: "OPENAI_API_KEY", hint: "starts with sk-. Unused while briefings run on Gemini.", secret: true },
  { key: "GEMINI_API_KEY", hint: "free key from aistudio.google.com/apikey", secret: true },
];

function parseEnv(raw: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of raw.split("\n")) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values.set(match[1]!, match[2]!.trim());
  }
  return values;
}

function writeKey(raw: string, key: string, value: string): string {
  const line = `${key}=${value}`;
  if (new RegExp(`^${key}=`, "m").test(raw)) return raw.replace(new RegExp(`^${key}=.*$`, "m"), line);
  return `${raw.trimEnd()}\n${line}\n`;
}

const rl = createInterface({ input, output });
const before = await readFile(ENV_PATH, "utf8");
const existing = parseEnv(before);
let next = before;
const written: string[] = [];

console.log("Filling empty keys in .env. Instagram keys are left untouched.\n");
console.log("R2 token: https://dash.cloudflare.com/?to=/:account/r2/api-tokens");
console.log("OpenAI:   https://platform.openai.com/api-keys\n");

for (const item of PROMPTS) {
  const current = existing.get(item.key) ?? "";
  if (current) {
    console.log(`${item.key}: already set, left as-is`);
    continue;
  }
  const fallback = item.key === "R2_BUCKET_NAME" ? "tech-indaba-assets" : "";
  const answer = (await rl.question(`${item.key} (${item.hint}): `)).trim();
  const value = answer || fallback;
  if (!value) {
    console.log(`  skipped`);
    continue;
  }
  next = writeKey(next, item.key, value);
  written.push(item.key);
}

rl.close();

for (const key of PROTECTED) {
  const pattern = new RegExp(`^${key}=(.*)$`, "m");
  const was = before.match(pattern)?.[1] ?? "";
  const now = next.match(pattern)?.[1] ?? "";
  if (was !== now) throw new Error(`Refusing to write: ${key} would have changed.`);
}

if (written.length === 0) {
  console.log("\nNothing to write.");
} else {
  await writeFile(ENV_PATH, next.endsWith("\n") ? next : `${next}\n`);
  console.log(`\nWrote ${written.join(", ")}. Instagram keys unchanged.`);
}
