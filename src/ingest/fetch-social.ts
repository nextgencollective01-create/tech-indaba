import { chromium, type BrowserContext } from "playwright";

export interface SocialPost {
  outlet: string;
  region: "global" | "africa";
  title: string;
  url: string;
  publishedAt: string;
  summary: string;
  imageUrls: string[];
}

const PAGES = [
  { network: "instagram", handle: "forbesafrica", name: "Forbes Africa", region: "africa" },
  { network: "instagram", handle: "techcabal", name: "TechCabal", region: "africa" },
  { network: "instagram", handle: "mybroadband", name: "MyBroadband", region: "africa" },
  { network: "facebook", handle: "forbes.africa", name: "Forbes Africa", region: "africa" },
  { network: "facebook", handle: "techcabal", name: "TechCabal", region: "africa" },
  { network: "facebook", handle: "mybroadband", name: "MyBroadband", region: "africa" },
] as const;

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function decode(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, digits: string) => String.fromCharCode(Number(digits)))
    .replace(/&#x([0-9a-f]+);/gi, (_, digits: string) => String.fromCharCode(parseInt(digits, 16)))
    .trim();
}

function stripHtml(value: string): string {
  return decode(value.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function meta(html: string, prop: string): string {
  const pattern = new RegExp(
    `<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`,
    "i",
  );
  const match = html.match(pattern);
  return decode(match?.[1] ?? match?.[2] ?? "");
}

function unwrapFacebook(href: string): string {
  try {
    const url = new URL(href);
    const host = url.hostname.replace(/^www\./, "");
    if (host.endsWith("facebook.com") && url.searchParams.get("u")) return url.searchParams.get("u")!;
    return href;
  } catch {
    return href;
  }
}

function isArticleUrl(href: string): boolean {
  try {
    const url = new URL(href);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.replace(/^www\./, "");
    if (host.endsWith("facebook.com") || host.endsWith("instagram.com") || host === "fb.me" || host === "l.facebook.com") {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function titleFromCaption(caption: string): string {
  const lines = caption
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 24 && !/^[#@]/.test(line));
  const line = lines[0] ?? caption.trim();
  const sentence = line.split(/(?<=[.!?])\s/)[0] ?? line;
  return sentence.replace(/\s+/g, " ").slice(0, 140);
}

function instagramCaption(raw: string): string {
  return raw
    .replace(/^[\d,.]+\s+likes?,\s+[\d,.]+\s+comments?\s+-\s+\S+\s+on\s+[^:]+:\s*/i, "")
    .replace(/^"|"$/g, "")
    .trim();
}

function facebookTime(text: string): string {
  const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  const absolute = text.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s+at\s+(\d{1,2}):(\d{2})/);
  if (absolute) {
    const month = months.indexOf(absolute[2]!.toLowerCase());
    if (month >= 0) {
      return new Date(Date.UTC(Number(absolute[3]), month, Number(absolute[1]), Number(absolute[4]) - 2, Number(absolute[5]))).toISOString();
    }
  }
  const relative = text.match(/(\d+)\s*(minutes?|hours?|days?)\s+ago/i);
  if (!relative) return "";
  const amount = Number(relative[1]);
  const unit = relative[2]!.toLowerCase();
  const ms = unit.startsWith("day") ? 86_400_000 : unit.startsWith("hour") ? 3_600_000 : 60_000;
  return new Date(Date.now() - amount * ms).toISOString();
}

function facebookHeadline(text: string, pageName: string): string {
  const lines = text
    .split(/\n+/)
    .map((line) => line.replace(/…\s*See more$/i, "").trim())
    .filter((line) => {
      if (line.length < 28) return false;
      if (line.toLowerCase() === pageName.toLowerCase()) return false;
      if (/^(like|comment|share|see more|all reactions|follow)\b/i.test(line)) return false;
      if (/^\d+\s*(m|h|d|minutes?|hours?|days?)/i.test(line)) return false;
      if (/\b\d{4}\b/.test(line) && /\bat\s+\d{1,2}:\d{2}\b/.test(line)) return false;
      if (/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(line)) return false;
      if (/^[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(line)) return false;
      return true;
    });
  const full = lines.find((line) => !line.endsWith("…")) ?? lines[0] ?? "";
  return full.slice(0, 140);
}

async function articleBlurb(url: string): Promise<{ title: string; summary: string; image?: string } | null> {
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; tech-indaba/0.1)", Accept: "text/html" },
      signal: AbortSignal.timeout(12_000),
      redirect: "follow",
    });
    if (!response.ok) return null;
    const html = await response.text();
    const title = meta(html, "og:title");
    const description = meta(html, "og:description");
    const image = meta(html, "og:image");
    const summary = [description, stripHtml(html).slice(0, 2500)].filter(Boolean).join("\n\n").slice(0, 4000);
    if (!title && summary.length < 80) return null;
    return { title, summary, image: image || undefined };
  } catch {
    return null;
  }
}

async function readInstagram(context: BrowserContext, source: (typeof PAGES)[number]): Promise<SocialPost[]> {
  const tab = await context.newPage();
  try {
    await tab.goto(`https://www.instagram.com/${source.handle}/`, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await tab.waitForTimeout(1500);
    const hrefs = await tab.locator("a").evaluateAll((els) =>
      [...new Set(els.map((el) => (el as HTMLAnchorElement).href))].filter((href) => /instagram\.com\/[^/]+\/(p|reel)\//.test(href)),
    );
    const posts: SocialPost[] = [];
    for (const href of hrefs.slice(0, 2)) {
      await tab.goto(href, { waitUntil: "domcontentloaded", timeout: 20_000 });
      await tab.waitForTimeout(800);
      const raw = (await tab.locator('meta[property="og:description"]').getAttribute("content")) ?? "";
      const image = (await tab.locator('meta[property="og:image"]').getAttribute("content")) ?? "";
      const publishedAt = (await tab.locator("time").first().getAttribute("datetime").catch(() => null)) ?? "";
      const caption = instagramCaption(raw);
      if (!publishedAt || caption.length < 80) continue;
      posts.push({
        outlet: `${source.name} · IG`,
        region: source.region,
        title: titleFromCaption(caption),
        url: href.split("?")[0]!,
        publishedAt,
        summary: caption.slice(0, 4000),
        imageUrls: image ? [image] : [],
      });
    }
    return posts;
  } catch (err) {
    console.log(`Instagram @${source.handle}: ${(err as Error).message}`);
    return [];
  } finally {
    await tab.close();
  }
}

async function readFacebook(context: BrowserContext, source: (typeof PAGES)[number]): Promise<SocialPost[]> {
  const tab = await context.newPage();
  try {
    await tab.goto(`https://www.facebook.com/${source.handle}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await tab.waitForTimeout(2000);
    const count = await tab.locator("[role=article]").count();
    const posts: SocialPost[] = [];
    for (let i = 0; i < Math.min(count, 2); i += 1) {
      const article = tab.locator("[role=article]").nth(i);
      const text = await article.innerText();
      if (text.trim().length < 40) continue;
      const hrefs = await article.locator("a").evaluateAll((els) => els.map((el) => (el as HTMLAnchorElement).href));
      const html = await article.evaluate((el) => el.innerHTML);
      const embedded = [...html.matchAll(/https?:\/\/[^"'\\\s<>]+/g)].map((match) =>
        unwrapFacebook(match[0].replace(/&amp;/g, "&")),
      );
      const articleUrl = [...hrefs, ...embedded].map(unwrapFacebook).find((href) => isArticleUrl(href));
      const permalink = hrefs.find((href) => /facebook\.com\/.+\/(posts|photos|videos)\//.test(href)) ?? tab.url();
      const publishedAt = facebookTime(text);
      const headline = facebookHeadline(text, source.name);
      if (!publishedAt || !headline) continue;
      let title = headline;
      let summary = text.replace(/\s+/g, " ").trim().slice(0, 1500);
      let url = permalink;
      const imageUrls: string[] = [];
      if (articleUrl) {
        const blurb = await articleBlurb(articleUrl);
        if (blurb) {
          title = blurb.title || title;
          summary = blurb.summary || summary;
          url = articleUrl;
          if (blurb.image) imageUrls.push(blurb.image);
        }
      }
      posts.push({
        outlet: `${source.name} · FB`,
        region: source.region,
        title: title.slice(0, 140),
        url,
        publishedAt,
        summary,
        imageUrls,
      });
    }
    return posts;
  } catch (err) {
    console.log(`Facebook ${source.handle}: ${(err as Error).message}`);
    return [];
  } finally {
    await tab.close();
  }
}

async function scrape(): Promise<SocialPost[]> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      userAgent: UA,
      locale: "en-ZA",
      timezoneId: "Africa/Johannesburg",
    });
    await context.route("**/*", (route) => {
      const type = route.request().resourceType();
      if (type === "image" || type === "media" || type === "font") return route.abort();
      return route.continue();
    });
    const batches = await Promise.all(
      PAGES.map((source) => (source.network === "instagram" ? readInstagram(context, source) : readFacebook(context, source))),
    );
    await context.close();
    return batches.flat();
  } finally {
    await browser.close();
  }
}

/** Recent public posts from tech and business pages. Login is not required. */
export async function fetchSocialStories(): Promise<SocialPost[]> {
  try {
    const posts = await scrape();
    if (posts.length > 0) console.log(`Social: ${posts.length} posts from Instagram and Facebook`);
    return posts;
  } catch (err) {
    console.log(`Social pages: ${(err as Error).message}`);
    return [];
  }
}
