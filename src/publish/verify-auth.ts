import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";

const EXPECTED_USERNAME = "tech.indaba";
const EXPECTED_USER_ID = "17841480354594748";
const ENV_PATH = resolve(process.cwd(), ".env");

const token = process.env.IG_ACCESS_TOKEN?.trim() ?? "";
const version = process.env.GRAPH_API_VERSION?.trim() || "v26.0";
const configuredUserId = process.env.IG_USER_ID?.trim() ?? "";

const GraphError = z.object({
  error: z.object({
    message: z.string(),
    type: z.string().optional(),
    code: z.number().optional(),
    error_subcode: z.number().optional(),
    fbtrace_id: z.string().optional(),
  }),
});

const Account = z.object({
  id: z.string(),
  user_id: z.union([z.string(), z.number()]).optional(),
  username: z.string(),
  account_type: z.string().optional(),
});
type Account = z.infer<typeof Account>;

type Attempt =
  | { ok: true; source: string; account: Account }
  | { ok: false; source: string; reason: string };

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

async function query(host: string, path: string, fields: string): Promise<Attempt> {
  const source = `${host}/${version}/${path}?fields=${fields}`;
  const url = new URL(`https://${source}`);
  url.searchParams.set("access_token", token);

  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    return { ok: false, source, reason: `network error: ${(err as Error).message}` };
  }

  const body: unknown = await res.json().catch(() => null);
  const error = GraphError.safeParse(body);
  if (error.success) {
    const e = error.data.error;
    const codes = [e.type, e.code, e.error_subcode].filter(Boolean).join(" / ");
    return { ok: false, source, reason: `HTTP ${res.status} ${codes}: ${e.message}` };
  }

  const account = Account.safeParse(body);
  if (!res.ok || !account.success) {
    return { ok: false, source, reason: `HTTP ${res.status}: unexpected response shape` };
  }
  return { ok: true, source, account: account.data };
}

async function saveUserId(id: string): Promise<void> {
  const env = await readFile(ENV_PATH, "utf8");
  const next = /^IG_USER_ID=.*$/m.test(env)
    ? env.replace(/^IG_USER_ID=.*$/m, `IG_USER_ID=${id}`)
    : `${env.trimEnd()}\nIG_USER_ID=${id}\n`;
  await writeFile(ENV_PATH, next);
}

async function main(): Promise<void> {
  if (!token) fail("IG_ACCESS_TOKEN is not set in .env");
  console.log(`Token: present (${token.length} chars) · Graph API ${version}`);

  // Instagram Login tokens resolve on graph.instagram.com, where `id` is app-scoped and
  // `user_id` is the professional account ID. Facebook Login tokens need graph.facebook.com.
  const attempts: Attempt[] = [
    await query("graph.instagram.com", "me", "id,user_id,username,account_type"),
  ];
  if (!attempts[0]!.ok) {
    attempts.push(
      await query("graph.facebook.com", configuredUserId || EXPECTED_USER_ID, "id,username"),
    );
  }

  for (const a of attempts) {
    console.log(`${a.ok ? "✓" : "·"} ${a.source}${a.ok ? "" : ` → ${a.reason}`}`);
  }

  const hit = attempts.find((a): a is Extract<Attempt, { ok: true }> => a.ok);
  if (!hit) fail("Token could not be verified against either endpoint.");

  const { account } = hit;
  const resolvedId = String(account.user_id ?? account.id);
  console.log(
    `Account: @${account.username} · id ${resolvedId}` +
      (account.account_type ? ` · ${account.account_type}` : ""),
  );

  if (account.username.toLowerCase() !== EXPECTED_USERNAME) {
    fail(`Token belongs to @${account.username}, expected @${EXPECTED_USERNAME}.`);
  }
  if (resolvedId !== EXPECTED_USER_ID) {
    fail(`Account ID ${resolvedId} does not match expected ${EXPECTED_USER_ID}.`);
  }

  if (!configuredUserId) {
    await saveUserId(resolvedId);
    console.log(`Saved IG_USER_ID=${resolvedId} to .env`);
  } else if (configuredUserId !== resolvedId) {
    fail(`IG_USER_ID in .env (${configuredUserId}) does not match ${resolvedId}.`);
  }

  console.log(`✓ Authenticated as @${EXPECTED_USERNAME} (${resolvedId})`);
}

await main();
