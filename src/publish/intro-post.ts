import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { uploadSlides } from "../storage/r2-upload.js";
import { deleteMedia, publishImage } from "./instagram.js";

const MERCOR_MEDIA_ID = "18660825976035183";
const ROOT = resolve(import.meta.dirname, "../..");
const OUT = resolve(ROOT, "output/intro");

const CAPTION = `This is Tech Indaba.

Real tech news, cut down to the part that matters: who did what, the number behind it, and why you should care. Built for young people who actually follow this stuff.

No fluff. No recycled takes. Just the story, then the point.

#techindaba #technews #africantech #southafrica #ai #startups #software #coding #buildinpublic #techcommunity #innovation #futureoftech #indaba #learntocode #tech`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<link rel="stylesheet" href="${pathToFileURL(resolve(ROOT, "assets/fonts/fonts.css")).href}" />
<style>
  * { margin: 0; box-sizing: border-box; }
  html, body { width: 1080px; height: 1350px; overflow: hidden; }
  body {
    background: #0B0E14; color: #F8FAFC;
    font-family: Inter, sans-serif;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
  }
  img { mix-blend-mode: lighten; }
  .line {
    margin-top: 48px; font: 500 22px/1.2 "JetBrains Mono", monospace;
    letter-spacing: 0.08em; text-transform: uppercase; color: #F59E0B;
  }
  .handle { margin-top: 24px; font-size: 28px; font-weight: 600; }
</style>
</head>
<body>
  <img src="${pathToFileURL(resolve(ROOT, "assets/logo.png")).href}" width="640" height="640" alt="Tech Indaba" />
  <div class="line">Tech, explained</div>
  <div class="handle">@tech.indaba</div>
</body>
</html>`;

try {
  console.log(`Deleting Mercor post ${MERCOR_MEDIA_ID}`);
  await deleteMedia(MERCOR_MEDIA_ID);
  console.log("Deleted.");
} catch (err) {
  console.error(`Could not delete ${MERCOR_MEDIA_ID}: ${(err as Error).message}`);
  console.error("The token can publish, but it cannot delete. Remove that post in the Instagram app.");
}

await mkdir(OUT, { recursive: true });
const htmlPath = resolve(OUT, "intro.html");
const jpegPath = resolve(OUT, "01.jpg");
await writeFile(htmlPath, html);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(htmlPath).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: jpegPath, type: "jpeg", quality: 92 });
} finally {
  await browser.close();
}

const [url] = await uploadSlides([jpegPath], "intro");
if (!url) throw new Error("Upload did not return a URL");
const mediaId = await publishImage(url, CAPTION);
console.log(`Published intro ${mediaId}`);
console.log(jpegPath);
