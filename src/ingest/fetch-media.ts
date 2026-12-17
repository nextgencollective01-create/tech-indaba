import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const ENTITIES = resolve(ROOT, "assets/entities");
const MEDIA = resolve(ROOT, "output/media");
const UA = "tech-indaba/0.1 (https://instagram.com/tech.indaba)";

const KNOWN = [
  ["sam altman", "Sam Altman"],
  ["dario amodei", "Dario Amodei"],
  ["sundar pichai", "Sundar Pichai"],
  ["jensen huang", "Jensen Huang"],
  ["elon musk", "Elon Musk"],
  ["openai", "OpenAI"],
  ["anthropic", "Anthropic"],
  ["nvidia", "Nvidia"],
  ["google", "Google"],
] as const;

export interface ResolvedPhoto {
  path: string;
  credit: string;
  source: "entity" | "article" | "logo";
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "image";
}

/** JPEG, PNG, GIF, and WebP sizes. Works on the cloud runner, which has no `sips`. */
function imageSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length >= 24 && buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length >= 10 && buf.toString("ascii", 0, 3) === "GIF") {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  if (buf.length >= 30 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X") return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (chunk === "VP8 " && buf.length >= 30) {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === "VP8L" && buf.length >= 25) {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1] ?? 0;
      if (marker === 0xd8 || marker === 0xd9) {
        offset += 2;
        continue;
      }
      const size = buf.readUInt16BE(offset + 2);
      if (size < 2) break;
      if (marker >= 0xc0 && marker <= 0xc2) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      offset += 2 + size;
    }
  }
  return null;
}

async function dimensions(file: string): Promise<{ width: number; height: number } | null> {
  try {
    return imageSize(await readFile(file));
  } catch {
    return null;
  }
}

async function download(url: string, dest: string, minSide = 400): Promise<boolean> {
  const response = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "image/*,*/*" },
    signal: AbortSignal.timeout(20_000),
    redirect: "follow",
  });
  if (!response.ok) return false;
  const type = response.headers.get("content-type") ?? "";
  if (type && !type.startsWith("image/") && !type.includes("svg")) return false;
  await mkdir(resolve(dest, ".."), { recursive: true });
  await writeFile(dest, Buffer.from(await response.arrayBuffer()));
  const size = await dimensions(dest);
  if (!size || Math.min(size.width, size.height) < minSide) {
    await rm(dest, { force: true });
    return false;
  }
  return true;
}

async function articleImage(pageUrl: string): Promise<string | null> {
  const response = await fetch(pageUrl, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; tech-indaba/0.1)", Accept: "text/html" },
    signal: AbortSignal.timeout(15_000),
    redirect: "follow",
  });
  if (!response.ok) return null;
  const html = (await response.text()).slice(0, 200_000);
  const patterns = [
    /property=["']og:image:secure_url["'][^>]*content=["']([^"']+)["']/i,
    /content=["']([^"']+)["'][^>]*property=["']og:image:secure_url["']/i,
    /property=["']og:image["'][^>]*content=["']([^"']+)["']/i,
    /content=["']([^"']+)["'][^>]*property=["']og:image["']/i,
    /name=["']twitter:image["'][^>]*content=["']([^"']+)["']/i,
    /content=["']([^"']+)["'][^>]*name=["']twitter:image["']/i,
  ];
  for (const pattern of patterns) {
    const found = html.match(pattern)?.[1];
    if (found) return found.replace(/&amp;/g, "&");
  }
  return null;
}

async function commonsImage(query: string): Promise<string | null> {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("format", "json");
  url.searchParams.set("generator", "search");
  url.searchParams.set("gsrsearch", `${query} filetype:bitmap`);
  url.searchParams.set("gsrnamespace", "6");
  url.searchParams.set("gsrlimit", "8");
  url.searchParams.set("prop", "imageinfo");
  url.searchParams.set("iiprop", "url|size|mime");
  const response = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) return null;
  const body = (await response.json()) as {
    query?: { pages?: Record<string, { imageinfo?: { url: string; mime?: string; width?: number; height?: number }[] }> };
  };
  const pages = Object.values(body.query?.pages ?? {});
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info?.url || !info.mime?.startsWith("image/")) continue;
    const shortSide = Math.min(info.width ?? 0, info.height ?? 0);
    const longSide = Math.max(info.width ?? 0, info.height ?? 0);
    if (shortSide < 180 || longSide < 360) continue;
    return info.url;
  }
  return null;
}

function guessEntity(text: string, explicit?: string): string | null {
  if (explicit?.trim()) return explicit.trim();
  const hay = text.toLowerCase();
  return KNOWN.find(([needle]) => hay.includes(needle))?.[1] ?? null;
}

/** Feed image, then the article hero, then a Commons photo or logo. */
export async function resolveStoryMedia(
  story: { title: string; url: string; summary: string; imageUrls?: string[] },
  entityQuery?: string,
): Promise<ResolvedPhoto | null> {
  const heroDest = resolve(MEDIA, `${slug(new URL(story.url).pathname)}.jpg`);
  try {
    await readFile(heroDest);
    const size = await dimensions(heroDest);
    if (size && Math.min(size.width, size.height) >= 180) {
      return { path: heroDest, credit: "Article image", source: "article" };
    }
  } catch {
    /* not cached */
  }

  for (const candidate of story.imageUrls ?? []) {
    try {
      if (await download(candidate, heroDest, 400)) {
        return { path: heroDest, credit: "Article image", source: "article" };
      }
    } catch {
      /* try the next image */
    }
  }

  try {
    const hero = await articleImage(story.url);
    if (hero && (await download(hero, heroDest, 400))) {
      return { path: heroDest, credit: "Article image", source: "article" };
    }
  } catch {
    /* site blocked the fetch */
  }

  const query = guessEntity(`${story.title} ${story.summary}`, entityQuery);
  if (!query) return null;
  const cached = resolve(ENTITIES, `${slug(query)}.jpg`);
  try {
    await readFile(cached);
    return { path: cached, credit: `${query} · Wikimedia Commons`, source: "entity" };
  } catch {
    /* download */
  }
  try {
    const remote = (await commonsImage(`${query} logo`)) ?? (await commonsImage(query));
    const isLogo = remote ? /logo|wordmark|icon/i.test(remote) : false;
    if (remote && (await download(remote, cached, isLogo ? 180 : 400))) {
      return {
        path: cached,
        credit: `${query} · Wikimedia Commons`,
        source: isLogo ? "logo" : "entity",
      };
    }
  } catch {
    /* commons failed */
  }
  return null;
}
