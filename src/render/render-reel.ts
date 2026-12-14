import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { buildSlides, type Post } from "../templates/post.js";
import { defaultAssets } from "./render-carousel.js";

const exec = promisify(execFile);
const ROOT = resolve(import.meta.dirname, "../..");
const REEL_MS = 6_000;

const MOTION = `
  html, body { height: 1920px !important; }
  h1 { animation: rise 1.1s ease both; }
  .bleed, .cut { animation: zoom 6s linear both; transform-origin: center; }
  @keyframes rise { from { transform: translateY(48px); opacity: 0; } to { transform: none; opacity: 1; } }
  @keyframes zoom { from { transform: scale(1); } to { transform: scale(1.08); } }
`;

/** Records a 6s kinetic or photo reel and converts it to MP4 when ffmpeg is installed. */
export async function renderReel(
  content: Post,
  options: { photoPath?: string; outRoot?: string } = {},
): Promise<{ file: string }> {
  if (content.theme !== "kinetic-color" && content.theme !== "photo-headline") {
    throw new Error(`Reels use kinetic-color or photo-headline, got ${content.theme}`);
  }
  const [slide] = buildSlides(
    { ...content, postFormat: "single", slides: content.slides.slice(0, 1) },
    {
      fontsCss: defaultAssets.fontsCss,
      logoMark: defaultAssets.logoMark,
      photo: options.photoPath ? pathToFileURL(options.photoPath).href : undefined,
    },
  );
  if (!slide) throw new Error("Reel has no slide");
  const html = slide.html.replace("</style>", `${MOTION}</style>`);
  const outDir = resolve(options.outRoot ?? resolve(ROOT, "output"), content.slug);
  await mkdir(outDir, { recursive: true });
  const htmlPath = resolve(outDir, "reel.html");
  await writeFile(htmlPath, html);

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1080, height: 1920 },
    recordVideo: { dir: outDir, size: { width: 1080, height: 1920 } },
  });
  let webm = "";
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(REEL_MS);
    const video = page.video();
    await context.close();
    webm = video ? await video.path() : "";
  } finally {
    await browser.close();
  }
  if (!webm) throw new Error("Playwright did not write a reel video");

  const mp4 = resolve(outDir, "reel.mp4");
  try {
    await exec("ffmpeg", ["-y", "-i", webm, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", mp4]);
    return { file: mp4 };
  } catch {
    console.log("ffmpeg is not installed; left the reel as WebM.");
    return { file: webm };
  }
}
