import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import {
  buildCarousel,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type AssetUrls,
  type CarouselContent,
} from "../templates/carousel.js";
import { buildSlides, STORY_HEIGHT, STORY_WIDTH, type Post } from "../templates/post.js";

const ROOT = resolve(import.meta.dirname, "../..");
const JPEG_QUALITY = 92;

const assetUrl = (...parts: string[]) => pathToFileURL(resolve(ROOT, "assets", ...parts)).href;

export const defaultAssets: AssetUrls = {
  fontsCss: assetUrl("fonts", "fonts.css"),
  logo: assetUrl("logo.png"),
  logoMark: assetUrl("logo-mark.png"),
};

export interface RenderResult {
  outDir: string;
  files: string[];
}

/** Renders every slide to `output/<slug>/NN.jpg`. Throws if any text overflows its layout. */
export async function renderCarousel(
  content: CarouselContent,
  options: { outRoot?: string; assets?: AssetUrls } = {},
): Promise<RenderResult> {
  const slides = buildCarousel(content, options.assets ?? defaultAssets);
  const outDir = resolve(options.outRoot ?? resolve(ROOT, "output"), content.slug);
  const htmlDir = resolve(outDir, "html");

  await mkdir(htmlDir, { recursive: true });
  for (const f of await readdir(outDir)) {
    if (/^\d{2}\.jpg$/.test(f)) await rm(resolve(outDir, f));
  }

  const browser = await chromium.launch();
  const files: string[] = [];
  try {
    const page = await browser.newPage({
      viewport: { width: SLIDE_WIDTH, height: SLIDE_HEIGHT },
      deviceScaleFactor: 1,
    });

    for (const slide of slides) {
      const htmlPath = resolve(htmlDir, `${slide.name}.html`);
      await writeFile(htmlPath, slide.html);
      await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });

      const problems = await page.evaluate(async () => {
        await document.fonts.ready;
        const issues: string[] = [];

        for (const img of Array.from(document.images)) {
          if (!img.complete || img.naturalWidth === 0) issues.push(`image failed to load: ${img.src}`);
        }
        for (const family of ['800 72px "Inter"', '500 22px "JetBrains Mono"']) {
          if (!document.fonts.check(family)) issues.push(`font not loaded: ${family}`);
        }
        for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-max-lines]"))) {
          const max = Number(el.dataset.maxLines);
          const lines = Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight));
          if (lines > max) issues.push(`"${el.textContent?.trim()}" runs to ${lines} lines (max ${max})`);
        }
        for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-fit]"))) {
          const region = el.parentElement!;
          const style = getComputedStyle(region);
          const box = region.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          const top = box.top + parseFloat(style.paddingTop);
          const bottom = box.bottom - parseFloat(style.paddingBottom);
          if (r.top < top - 1 || r.bottom > bottom + 1) {
            issues.push(`content is ${Math.ceil(r.height - (bottom - top))}px too tall for its area`);
          }
        }
        return issues;
      });

      if (problems.length > 0) {
        throw new Error(`Slide ${slide.name} (${htmlPath}):\n  - ${problems.join("\n  - ")}`);
      }

      const file = resolve(outDir, `${slide.name}.jpg`);
      await page.screenshot({ path: file, type: "jpeg", quality: JPEG_QUALITY });
      files.push(file);
    }
  } finally {
    await browser.close();
  }

  return { outDir, files };
}

/** Renders a themed single or carousel to `output/<slug>/NN.jpg`. */
export async function renderPost(
  content: Post,
  options: { photoPath?: string; photoCredit?: string; logoText?: string; photoFit?: "cover" | "contain"; outRoot?: string } = {},
): Promise<RenderResult> {
  const slides = buildSlides(content, {
    fontsCss: defaultAssets.fontsCss,
    logoMark: defaultAssets.logoMark,
    photo: options.photoPath ? pathToFileURL(options.photoPath).href : undefined,
    photoCredit: options.photoCredit,
    logoText: options.logoText,
    photoFit: options.photoFit,
  });
  const outDir = resolve(options.outRoot ?? resolve(ROOT, "output"), content.slug);
  const htmlDir = resolve(outDir, "html");
  await mkdir(htmlDir, { recursive: true });
  for (const f of await readdir(outDir)) {
    if (/^\d{2}\.jpg$/.test(f)) await rm(resolve(outDir, f));
  }

  const browser = await chromium.launch();
  const files: string[] = [];
  try {
    const page = await browser.newPage({
      viewport: { width: SLIDE_WIDTH, height: SLIDE_HEIGHT },
      deviceScaleFactor: 1,
    });
    for (const slide of slides) {
      const htmlPath = resolve(htmlDir, `${slide.name}.html`);
      await writeFile(htmlPath, slide.html);
      await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
      const problems = await page.evaluate(async () => {
        await document.fonts.ready;
        const issues: string[] = [];
        for (const img of Array.from(document.images)) {
          if (!img.complete || img.naturalWidth === 0) issues.push(`image failed to load: ${img.alt || img.className || "image"}`);
        }
        for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-max-lines]"))) {
          const max = Number(el.dataset.maxLines);
          const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
          const lines = lineHeight > 0 ? Math.round(el.offsetHeight / lineHeight) : 1;
          if (lines > max) issues.push(`headline runs to ${lines} lines (max ${max})`);
        }
        return issues;
      });
      if (problems.length > 0) throw new Error(`Slide ${slide.name}:\n  - ${problems.join("\n  - ")}`);
      const file = resolve(outDir, `${slide.name}.jpg`);
      await page.screenshot({ path: file, type: "jpeg", quality: JPEG_QUALITY });
      files.push(file);
    }
  } finally {
    await browser.close();
  }
  return { outDir, files };
}

/** Renders the feed image as a 1080×1920 story repost at `output/<slug>/story.jpg`. */
export async function renderStory(
  content: Post,
  options: { slidePath: string; outRoot?: string },
): Promise<{ file: string }> {
  const slideUrl = pathToFileURL(options.slidePath).href;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8" />
<link rel="stylesheet" href="${defaultAssets.fontsCss}" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${STORY_WIDTH}px; height: ${STORY_HEIGHT}px; overflow: hidden; background: #0B0E14; color: #F8FAFC; font-family: Inter, sans-serif; }
  .brand { position: absolute; top: 280px; left: 0; right: 0; display: flex; align-items: center; justify-content: center; gap: 16px; }
  .brand img { mix-blend-mode: lighten; }
  .series { font: 500 26px/1 "JetBrains Mono", monospace; letter-spacing: 0.08em; text-transform: uppercase; }
  .card { position: absolute; top: 400px; left: 110px; width: 860px; box-shadow: 0 24px 80px rgba(0,0,0,0.45); }
  .card img { width: 100%; height: auto; display: block; }
  .hint { position: absolute; left: 80px; right: 80px; bottom: 300px; text-align: center; font: 500 28px/1.3 "JetBrains Mono", monospace; letter-spacing: 0.04em; text-transform: uppercase; color: #F59E0B; }
</style></head><body>
<header class="brand"><img src="${defaultAssets.logoMark}" width="64" height="64" alt="" /><span class="series">${content.series.replace(/[&<>]/g, "")}</span></header>
<figure class="card"><img src="${slideUrl}" alt="" /></figure>
<p class="hint">New on the feed</p>
</body></html>`;
  const outDir = resolve(options.outRoot ?? resolve(ROOT, "output"), content.slug);
  const htmlDir = resolve(outDir, "html");
  await mkdir(htmlDir, { recursive: true });
  const htmlPath = resolve(htmlDir, "story.html");
  await writeFile(htmlPath, html);

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: STORY_WIDTH, height: STORY_HEIGHT },
      deviceScaleFactor: 1,
    });
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
    const problems = await page.evaluate(async () => {
      await document.fonts.ready;
      const issues: string[] = [];
      for (const img of Array.from(document.images)) {
        if (!img.complete || img.naturalWidth === 0) issues.push("image failed to load");
      }
      for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-max-lines]"))) {
        const max = Number(el.dataset.maxLines);
        const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
        const lines = lineHeight > 0 ? Math.round(el.offsetHeight / lineHeight) : 1;
        if (lines > max) issues.push(`headline runs to ${lines} lines (max ${max})`);
      }
      return issues;
    });
    if (problems.length > 0) throw new Error(`Story:\n  - ${problems.join("\n  - ")}`);
    const file = resolve(outDir, "story.jpg");
    await page.screenshot({ path: file, type: "jpeg", quality: JPEG_QUALITY });
    return { file };
  } finally {
    await browser.close();
  }
}
