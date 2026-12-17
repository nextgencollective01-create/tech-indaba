import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import Parser from "rss-parser";
import { z } from "zod";
import { resolveStoryMedia, type ResolvedPhoto } from "./fetch-media.js";
import { fetchSocialStories } from "./fetch-social.js";
import { Post, type Post as PostContent } from "../templates/post.js";

const ROOT = resolve(import.meta.dirname, "../..");
export const HISTORY_PATH = resolve(ROOT, "output/published-history.json");

const Region = z.enum(["global", "africa"]);
type Region = z.infer<typeof Region>;

const FEEDS = [
  { name: "TechCrunch AI", url: "https://techcrunch.com/category/artificial-intelligence/feed/", region: "global" },
  { name: "Ars Technica", url: "https://feeds.arstechnica.com/arstechnica/index", region: "global" },
  { name: "The Verge", url: "https://www.theverge.com/rss/index.xml", region: "global" },
  { name: "TechCabal", url: "https://techcabal.com/feed/", region: "africa" },
  { name: "TechCentral", url: "https://techcentral.co.za/feed", region: "africa" },
  { name: "Disrupt Africa", url: "https://disruptafrica.com/feed/", region: "africa" },
  { name: "MyBroadband", url: "https://mybroadband.co.za/news/feed", region: "africa" },
  { name: "ITWeb", url: "https://www.itweb.co.za/rss/latest", region: "africa" },
  { name: "Business Insider Africa", url: "https://africa.businessinsider.com/rss", region: "africa" },
  { name: "Rest of World", url: "https://restofworld.org/feed/latest/", region: "global" },
] as const;

const HistoryRecord = z.object({
  url: z.string(),
  region: Region.optional(),
  publishedAt: z.string().optional(),
  skipped: z.boolean().optional(),
});
const HistoryEntry = z.union([z.string(), HistoryRecord]);
type HistoryEntry = z.infer<typeof HistoryEntry>;
const HistoryFile = z.object({ urls: z.array(HistoryEntry) });

const ModelSlide = z.object({
  eyebrow: z.string(),
  headline: z.string(),
  highlight: z.string(),
  body: z.string(),
  stat: z.string(),
});

/** Flat schema sent to Gemini. Empty strings mean "omit". */
const ModelBriefing = z.object({
  slug: z.string(),
  postFormat: z.enum(["single", "carousel"]),
  theme: z.enum(["photo-headline", "editorial-grid", "kinetic-color", "tech-desk"]),
  accent: z.enum(["cobalt", "crimson", "emerald", "amber"]),
  entityQuery: z.string(),
  series: z.string(),
  slides: z.array(ModelSlide).min(1).max(5),
  caption: z.string(),
});
type ModelBriefing = z.infer<typeof ModelBriefing>;

export interface Story {
  outlet: string;
  region: Region;
  title: string;
  url: string;
  publishedAt: string;
  summary: string;
  imageUrls: string[];
}

export interface Briefing {
  story: Story;
  content: PostContent;
  caption: string;
  photo: ResolvedPhoto | null;
  /** Company or product name, drawn as a mark when no photo exists. */
  logoText: string;
}

const blank = (value: string) => {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

function canonicalUrl(raw: string): string {
  const url = new URL(raw);
  url.hash = "";
  const host = url.hostname.replace(/^www\./, "");
  if (host === "instagram.com" || host === "facebook.com" || host.endsWith(".facebook.com")) url.search = "";
  else {
    for (const key of [...url.searchParams.keys()]) {
      if (key.startsWith("utm_") || key === "ref" || key === "fbclid") url.searchParams.delete(key);
    }
  }
  return url.toString();
}

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function entryUrl(entry: HistoryEntry): string {
  return typeof entry === "string" ? entry : entry.url;
}

async function loadEntries(): Promise<HistoryEntry[]> {
  try {
    const parsed = HistoryFile.parse(JSON.parse(await readFile(HISTORY_PATH, "utf8")));
    return parsed.urls;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

export async function loadHistory(): Promise<Set<string>> {
  return new Set((await loadEntries()).map(entryUrl));
}

function postedEntries(entries: HistoryEntry[]): HistoryEntry[] {
  return entries.filter((entry) => typeof entry === "string" || !entry.skipped);
}

/** Recent mix of posts that actually went live. Skipped stories are ignored. */
function africaShare(entries: HistoryEntry[]): { africa: number; total: number; ratio: number } {
  const recent = postedEntries(entries).slice(-10);
  const africa = recent.filter((entry) => typeof entry !== "string" && entry.region === "africa").length;
  return { africa, total: recent.length, ratio: recent.length === 0 ? 0 : africa / recent.length };
}

export async function recordPublished(url: string, region?: Region): Promise<void> {
  const entries = await loadEntries();
  const canonical = canonicalUrl(url);
  const index = entries.findIndex((entry) => entryUrl(entry) === canonical);
  const record = region
    ? { url: canonical, region, publishedAt: new Date().toISOString() }
    : { url: canonical, skipped: true as const };
  if (index >= 0) {
    if (region) entries[index] = record;
  } else {
    entries.push(record);
  }
  await mkdir(resolve(ROOT, "output"), { recursive: true });
  await writeFile(HISTORY_PATH, `${JSON.stringify({ urls: entries }, null, 2)}\n`);
}

function sourceLine(outlet: string, publishedAt: string): string {
  const date = new Date(publishedAt);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const when = Number.isNaN(date.getTime())
    ? ""
    : ` · ${date.getUTCDate()} ${months[date.getUTCMonth()]}`;
  return `${outlet}${when}`.slice(0, 40);
}

const POOL_TTL_MS = 3 * 60 * 1000;
let poolCache: { at: number; stories: Story[]; failures: string[] } | null = null;

async function loadWebsiteStories(): Promise<{ stories: Story[]; failures: string[] }> {
  const parser = new Parser({
    timeout: 15_000,
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; tech-indaba/0.1)",
      Accept: "application/rss+xml, application/xml, text/xml",
    },
  });
  const failures: string[] = [];
  const stories: Story[] = [];
  const feedBatches = await Promise.all(
    FEEDS.map(async (feed) => {
      try {
        const parsed = await parser.parseURL(feed.url);
        const items: Story[] = [];
        for (const item of parsed.items) {
          if (!item.link || !item.title) continue;
          const rawItem = item as { content?: string; "content:encoded"?: string };
          const html = rawItem.content ?? rawItem["content:encoded"] ?? "";
          const imageUrls = [...String(html).matchAll(/<img[^>]+src=["']([^"']+)["']/gi)]
            .map((match) => match[1]?.replace(/&amp;/g, "&"))
            .filter((src): src is string => Boolean(src && /^https?:/i.test(src)));
          items.push({
            outlet: feed.name,
            region: feed.region,
            title: stripHtml(item.title),
            url: canonicalUrl(item.link),
            publishedAt: item.isoDate ?? item.pubDate ?? "",
            summary: stripHtml(item.contentSnippet ?? item.content ?? item.summary ?? "").slice(0, 4000),
            imageUrls,
          });
        }
        return items;
      } catch (err) {
        failures.push(`${feed.name}: ${(err as Error).message}`);
        return [];
      }
    }),
  );
  for (const batch of feedBatches) stories.push(...batch);
  return { stories, failures };
}

async function loadStoryPool(): Promise<{ stories: Story[]; failures: string[] }> {
  if (poolCache && Date.now() - poolCache.at < POOL_TTL_MS) return poolCache;
  const { stories, failures } = await loadWebsiteStories();
  const social = await fetchSocialStories();
  for (const post of social) {
    try {
      stories.push({ ...post, url: canonicalUrl(post.url) });
    } catch {
      /* a social permalink that is not a URL */
    }
  }
  poolCache = { at: Date.now(), stories, failures };
  return poolCache;
}

/** Reads every news site even when a post is not due, so a new story is already known. */
export async function watchFeeds(): Promise<void> {
  try {
    const seen = await loadHistory();
    const { stories, failures } = await loadWebsiteStories();
    const unseen = stories.filter((story) => !seen.has(story.url));
    const fresh = unseen.filter((story) => {
      const published = Date.parse(story.publishedAt);
      return Number.isFinite(published) && Date.now() - published < 6 * 60 * 60 * 1000;
    });
    const newest = [...unseen].sort(
      (a, b) => Date.parse(b.publishedAt || "0") - Date.parse(a.publishedAt || "0"),
    )[0];
    const lead = newest ? ` Newest: ${newest.outlet} · ${newest.title}` : "";
    console.log(
      `Watch: ${stories.length} stories across ${FEEDS.length} sites, ${unseen.length} unseen, ${fresh.length} from the last 6 hours.${lead}`,
    );
    if (failures.length > 0) console.log(`Watch feeds down: ${failures.join("; ")}`);
  } catch (err) {
    console.log(`Watch: ${(err as Error).message}`);
  }
}

/** Newest story whose URL is not already in the published history. */
export async function fetchNextStory(history = loadHistory()): Promise<Story> {
  const seen = await history;
  const { stories, failures } = await loadStoryPool();
  const unseen = stories.filter((story) => !seen.has(story.url));

  const byNewest = (a: Story, b: Story) => Date.parse(b.publishedAt || "0") - Date.parse(a.publishedAt || "0");
  const african = unseen.filter((story) => story.region === "africa").sort(byNewest);
  const global = unseen.filter((story) => story.region === "global").sort(byNewest);
  const mix = africaShare(await loadEntries());
  const needAfrica = mix.ratio < 0.3;
  const next = needAfrica ? (african[0] ?? global[0]) : (global[0] ?? african[0]);
  if (!next) {
    const why = failures.length > 0 ? ` Feed errors: ${failures.join("; ")}` : "";
    throw new Error(`No unprocessed stories found.${why}`);
  }
  if (failures.length > 0) console.log(`Skipped feeds: ${failures.join("; ")}`);
  console.log(
    `Mix: ${mix.africa}/${mix.total} recent posts are African. Feed: ${next.region} · ${next.outlet}`,
  );
  return next;
}

/** Year-in-review lists do not explain themselves as one headline. */
export function isYearInReview(title: string): boolean {
  return /\b(defining moments|year in review|in review|round-?up|look back|best of 20\d{2}|events that shaped|biggest stories|what we learned)\b/i.test(
    title,
  );
}

function fitExplanation(value: string): string | undefined {
  const text = blank(value);
  if (!text) return undefined;
  if (text.length <= 150) return text;
  const cut = text.slice(0, 150);
  const sentence = cut.match(/^[\s\S]*[.!?](?=\s|$)/);
  if (sentence && sentence[0].length >= 40) return sentence[0].trim();
  return cut.replace(/\s+\S*$/, "").trim();
}

const GENERIC_FACT = new Set([
  "the", "this", "that", "from", "with", "after", "before", "south", "africa", "african",
  "tech", "news", "what", "when", "where", "year", "years", "into", "over", "more", "than",
  "have", "been", "will", "says", "said", "also", "your", "their", "about",
]);
const VAGUE_COPY = /\b(look back|shaped the|pivotal|major shifts|major corporate|defining moments|the ecosystem|in review)\b/i;

function sourceFacts(story: Story): Set<string> {
  const facts = new Set<string>();
  const text = `${story.title}\n${story.summary}`;
  for (const match of text.matchAll(/\b\d[\d,.]*%?\b/g)) facts.add(match[0].toLowerCase());
  for (const match of text.matchAll(/\b[A-Z][A-Za-z0-9&.'-]{2,}(?:\s+[A-Z][A-Za-z0-9&.'-]{1,}){0,3}\b/g)) {
    const name = match[0].toLowerCase();
    if (!GENERIC_FACT.has(name)) facts.add(name);
  }
  return facts;
}

function usesFact(text: string, facts: Set<string>): boolean {
  const lower = text.toLowerCase();
  for (const fact of facts) {
    if (fact.length >= 3 && lower.includes(fact)) return true;
  }
  return false;
}

/** Empty when the slide and caption tell a stranger what happened. */
function whyItDoesNotMakeSense(
  slides: { headline: string; body?: string }[],
  caption: string,
  story: Story,
): string | null {
  const facts = sourceFacts(story);
  const prose = caption.split("\n")[0]?.trim() ?? "";
  const sentences = prose.split(/(?<=[.!?])\s+/).filter((sentence) => sentence.length > 0);
  if (sentences.length < 2) return "The caption needs two sentences: what happened, then why it matters.";
  if (VAGUE_COPY.test(prose)) return "The caption is a vague recap. Name who did what, with a place or figure from the article.";
  if (facts.size > 0 && !usesFact(prose, facts)) {
    return "The caption does not mention a company, person, place, or number from the article.";
  }
  for (const [index, slide] of slides.entries()) {
    const body = slide.body?.trim() ?? "";
    if (body.length < 40) return `Slide ${index + 1} is only a headline. Add a sentence under it that says what happened.`;
    if (facts.size > 0 && !usesFact(`${slide.headline} ${body}`, facts)) {
      return `Slide ${index + 1} does not use a fact from the article. Say who did what.`;
    }
  }
  return null;
}

const PHOTO_LOOKS = ["photo-headline", "kinetic-color", "editorial-grid"] as const;
const TYPE_LOOKS = ["kinetic-color", "tech-desk"] as const;
const ACCENTS = ["amber", "crimson", "cobalt", "emerald"] as const;

function toPost(
  model: ModelBriefing,
  story: Story,
  hasPhoto: boolean,
  photoSource: ResolvedPhoto["source"] | undefined,
  lookIndex: number,
): PostContent {
  const realPhoto = hasPhoto && photoSource !== "logo";
  const theme = realPhoto ? PHOTO_LOOKS[lookIndex % PHOTO_LOOKS.length]! : TYPE_LOOKS[lookIndex % TYPE_LOOKS.length]!;
  const format = model.postFormat;
  const slides = (format === "single" ? model.slides.slice(0, 1) : model.slides.slice(0, 5)).map((slide) => {
    const stat = blank(slide.stat);
    const highlight = stat || !slide.headline.includes(slide.highlight) ? undefined : blank(slide.highlight);
    return {
      eyebrow: slide.eyebrow.trim().slice(0, 28),
      headline: slide.headline.trim().slice(0, 90),
      highlight,
      body: fitExplanation(slide.body),
      stat: stat && stat.length <= 8 ? stat : undefined,
    };
  });
  return {
    slug: model.slug.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    postFormat: format,
    theme,
    accent: ACCENTS[lookIndex % ACCENTS.length],
    series: model.series.trim().slice(0, 28),
    source: sourceLine(story.outlet, story.publishedAt),
    slides,
  };
}

/** Free-tier models. Paid Gemini 4 models are not used. */
const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"] as const;

const SLIDE_SCHEMA = {
  type: "OBJECT",
  properties: {
    eyebrow: { type: "STRING" },
    headline: { type: "STRING" },
    highlight: { type: "STRING" },
    body: { type: "STRING" },
    stat: { type: "STRING" },
  },
  required: ["eyebrow", "headline", "highlight", "body", "stat"],
};

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    slug: { type: "STRING" },
    postFormat: { type: "STRING", enum: ["single", "carousel"] },
    theme: { type: "STRING", enum: ["photo-headline", "editorial-grid", "kinetic-color", "tech-desk"] },
    accent: { type: "STRING", enum: ["cobalt", "crimson", "emerald", "amber"] },
    entityQuery: { type: "STRING" },
    series: { type: "STRING" },
    slides: { type: "ARRAY", items: SLIDE_SCHEMA },
    caption: { type: "STRING" },
  },
  required: ["slug", "postFormat", "theme", "accent", "entityQuery", "series", "slides", "caption"],
} as const;

const SYSTEM = `You write Instagram posts for @tech.indaba. The audience is young and technical, in South Africa and across the continent, and also anyone who finds the post on Explore. Use only facts from the article. Do not invent numbers, quotes, names, prices, or a local deal that the article does not support.

The user message says whether this post is a single or a carousel. Follow that. A single is exactly 1 slide. A carousel is 4 or 5 slides, one event per slide.

A post must make sense to someone who has not opened the article and can only see the image. The headline is the news. The body under it is required on every slide, including a single: one or two plain sentences saying who did what, with a name, place, or number that appears in the article. Never leave body empty. Never publish a title with no explanation.

Do not write a caption that could sit under any story. Do not write "we look back", "shaped the continent", "pivotal", "major shifts", "defining moments", or "the ecosystem". State the event.

entityQuery is the person or company to photograph, such as "Sam Altman" or "OpenAI", or "" if none. accent is one of cobalt, crimson, emerald, amber.

Limits: eyebrow ≤ 28 characters. Headline ≤ 64 characters. body ≤ 22 words and at least one full sentence. stat ≤ 8 characters and only when the article states that figure, else "". highlight is an exact substring of that headline, or "". series ≤ 28 characters. slug is kebab-case.

caption: 2 or 3 sentences and no hashtags in those sentences. Sentence 1 names who did what, using a fact from the article. Sentence 2 says why it matters. Hashtags are added separately, away from the sentences. Mention #TechIndaba only if you include tags, plus #AfricanTech #SouthAfricaTech #AIinAfrica and 3 to 6 broad AI or tech tags.`;

const GLOBAL_BRIEF = `This is a global story. The headline stays sharp, punchy, and understandable anywhere so it can travel on Explore.
If postFormat is carousel, the last slide is the African takeaway only. Eyebrow: "Why it matters". Say why it matters in South Africa and Africa: a builder opportunity, ZAR or pricing, API access, or infrastructure. One real implication, not a invented local announcement.
If postFormat is single, the body and sentence 1 state the global news in plain words. Sentence 2 is why it matters in South Africa and Africa.`;

const AFRICA_BRIEF = `This is an African tech story. Write with high-status, authoritative energy. The headline and slides should treat a South African or pan-African breakthrough, funding round, data center, or builder as a main event in tech. Do not sound niche, small, or apologetic.`;

const AFRICA_LENS = /africa|south africa|\bsa\b|zar|rand\b/i;

function formatCaption(raw: string): string {
  const required = ["#TechIndaba", "#AfricanTech", "#SouthAfricaTech", "#AIinAfrica"];
  const found = raw.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const tag of [...required, ...found]) {
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  let prose = raw
    .replace(/#[\p{L}\p{N}_]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const tagLine = tags.join(" ");
  const room = 500 - tagLine.length - 4;
  if (prose.length > room) prose = prose.slice(0, Math.max(0, room)).replace(/\s+\S*$/, "").trim();
  return `${prose}\n\n\n\n${tagLine}`;
}

function logoTextFor(title: string, entity?: string): string {
  const named = entity?.trim();
  if (named && named.length <= 16 && !named.includes(" ") && !/^(how|why|what|when|despite|after|before|the|and|for|new|its|state)$/i.test(named)) {
    return named;
  }
  const branded = title.match(/\b[A-Z][A-Za-z]*\d+[A-Za-z]*\b|\b[A-Z][a-z]+(?:[A-Z][a-z]+)+\b/);
  return branded ? branded[0].slice(0, 16) : "";
}

function hasAfricaLens(text: string): boolean {
  return AFRICA_LENS.test(text);
}

async function complete(story: Story, correction: string, hasPhoto: boolean, wantCarousel: boolean): Promise<ModelBriefing> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error("GEMINI_API_KEY is not set in .env");

  const article = [
    `Outlet: ${story.outlet}`,
    `Title: ${story.title}`,
    `URL: ${story.url}`,
    `Published: ${story.publishedAt || "unknown"}`,
    `Region: ${story.region}`,
    `Photo available: ${hasPhoto ? "yes" : "no"}`,
    wantCarousel
      ? "Required format: carousel. Return 4 or 5 slides. Every slide needs a headline and a body sentence that names one fact from the article."
      : "Required format: single. Return exactly 1 slide. body is required: one or two sentences under the headline that explain what happened.",
    "",
    story.summary || "(no summary provided)",
    correction ? `\nThe previous draft failed validation. Fix these and change nothing else:\n${correction}` : "",
  ].join("\n");

  let lastError = "Gemini returned no briefing";
  for (const model of GEMINI_MODELS) {
    const url = new URL(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`);
    url.searchParams.set("key", key);
    const payload = JSON.stringify({
      systemInstruction: { parts: [{ text: `${SYSTEM}\n\n${story.region === "africa" ? AFRICA_BRIEF : GLOBAL_BRIEF}` }] },
      contents: [{ role: "user", parts: [{ text: article }] }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
        ...(model.endsWith("lite") ? {} : { thinkingConfig: { thinkingBudget: 0 } }),
      },
    });
    for (let tryNo = 1; tryNo <= 2; tryNo += 1) {
      let response: Response;
      try {
        response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        signal: AbortSignal.timeout(45_000),
      });
      } catch (err) {
        lastError = `Gemini ${model} timed out: ${(err as Error).message}`;
        console.log(lastError);
        continue;
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { message?: string };
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      } | null;
      if (response.status === 429 || response.status === 503) {
        lastError = `Gemini ${model} ${response.status}: ${body?.error?.message ?? "unavailable"}`;
        console.log(`${lastError} (try ${tryNo})`);
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        continue;
      }
      if (!response.ok) throw new Error(`Gemini ${model} ${response.status}: ${body?.error?.message ?? response.statusText}`);
      const text = body?.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
      if (!text || text.includes('"status": "UNAVAILABLE"')) {
        lastError = `Gemini ${model} returned no briefing`;
        continue;
      }
      try {
        return ModelBriefing.parse(JSON.parse(text));
      } catch (err) {
        lastError = `Gemini ${model} JSON: ${(err as Error).message}`;
        continue;
      }
    }
  }
  throw new Error(lastError);
}

/** Turn the newest unprocessed story into a themed post plus an Instagram caption. */
export async function briefNextStory(): Promise<Briefing> {
  const story = await fetchNextStory();
  console.log(`Story: ${story.outlet} — ${story.title}`);

  const published = (await loadEntries()).filter(
    (entry) => typeof entry !== "string" && entry.region && !entry.skipped,
  ).length;
  const wantCarousel = published % 5 === 4;
  console.log(`Format target: ${wantCarousel ? "carousel" : "single"}`);
  const earlyPhoto = await resolveStoryMedia(story);
  if (earlyPhoto) console.log(`Photo: ${earlyPhoto.source} — ${earlyPhoto.credit}`);
  else console.log("Photo: none yet");
  let correction = "";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const model = await complete(story, correction, Boolean(earlyPhoto), wantCarousel);
    const photo = earlyPhoto ?? (await resolveStoryMedia(story, blank(model.entityQuery)));
    if (photo) console.log(`Photo: ${photo.source} — ${photo.credit}`);
    else console.log("Photo: none, using a color or desk slide");
    const parsed = Post.safeParse(toPost(model, story, Boolean(photo), photo?.source, published));
    const countOk =
      parsed.success &&
      (parsed.data.postFormat === "single" ? parsed.data.slides.length === 1 : parsed.data.slides.length >= 4);
    const formatOk = parsed.success && parsed.data.postFormat === (wantCarousel ? "carousel" : "single");
    const caption = formatCaption(model.caption);
    const last = parsed.success ? parsed.data.slides.at(-1) : undefined;
    const lensOk =
      story.region === "africa" ||
      (parsed.success &&
        (parsed.data.postFormat === "single"
          ? hasAfricaLens(caption)
          : hasAfricaLens(`${last?.headline ?? ""} ${last?.body ?? ""}`)));
    const sense = parsed.success ? whyItDoesNotMakeSense(parsed.data.slides, caption, story) : "The draft could not be read.";
    if (parsed.success && countOk && formatOk && caption.trim() && lensOk && !sense) {
      console.log(`Format: ${parsed.data.postFormat} · theme: ${parsed.data.theme}`);
      console.log(`Headline: ${parsed.data.slides[0]?.headline}`);
      console.log(`Caption preview:\n${caption}`);
      return { story, content: parsed.data, caption, photo, logoText: logoTextFor(story.title, blank(model.entityQuery)) };
    }
    correction = !parsed.success
      ? parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("\n")
      : !formatOk
        ? wantCarousel
          ? "Required format is carousel with 4 or 5 slides."
          : "Required format is a single post with exactly 1 slide."
        : !lensOk
          ? "Global story is missing the South Africa and Africa angle. On a single, put it in sentence 2 of the caption. On a carousel, put it on the last slide."
          : sense || "single needs 1 slide; carousel needs 4 or 5; caption must not be empty";
    console.log(`Briefing attempt ${attempt} failed validation, retrying.`);
  }
  throw new Error(`Gemini briefing did not match the post schema.\n${correction}`);
}
