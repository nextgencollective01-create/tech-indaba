import "dotenv/config";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { briefNextStory, recordPublished } from "./ingest/fetch-news.js";
import { mediaPermalink, publishCarousel, publishImage, publishReel } from "./publish/instagram.js";
import { renderPost } from "./render/render-carousel.js";
import { renderReel } from "./render/render-reel.js";
import { uploadSlides } from "./storage/r2-upload.js";

const ROOT = resolve(import.meta.dirname, "..");
const LOCK = resolve(ROOT, "output/publish.lock");
const LOCK_STALE_MS = 20 * 60 * 1000;

async function withPublishLock<T>(fn: () => Promise<T>): Promise<T> {
  await mkdir(resolve(ROOT, "output"), { recursive: true });
  try {
    await writeFile(LOCK, String(process.pid), { flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    const age = Date.now() - (await stat(LOCK)).mtimeMs;
    if (age < LOCK_STALE_MS) throw new Error("A publish is already running");
    await writeFile(LOCK, String(process.pid));
  }
  try {
    return await fn();
  } finally {
    await rm(LOCK, { force: true });
  }
}

/** Briefs the next story, renders it, and publishes unless `dryRun` is set. */
export async function runPipeline(options: { dryRun?: boolean } = {}): Promise<{ url: string; mediaId?: string }> {
  const publish = async () => {
    const briefing = await briefNextStory();
    const photo = briefing.photo ?? undefined;
    const rendered = await renderPost(briefing.content, {
      photoPath: photo?.path,
      photoCredit: photo?.credit,
      logoText: briefing.logoText,
      photoFit: photo?.source === "logo" ? "contain" : "cover",
    });

    console.log(`Rendered ${rendered.files.length} slides → ${relative(process.cwd(), rendered.outDir)}/`);
    for (const file of rendered.files) console.log(`  ${relative(process.cwd(), file)}`);
    if (photo) console.log(`Photo file: ${relative(process.cwd(), photo.path)} (${photo.credit})`);
    console.log(`\nCaption:\n${briefing.caption}`);

    let reelFile: string | undefined;
    if (briefing.content.postFormat === "reel") {
      const reel = await renderReel(briefing.content, { photoPath: photo?.path });
      reelFile = reel.file;
      console.log(`Reel: ${relative(process.cwd(), reel.file)}`);
    }

    if (options.dryRun) {
      console.log("\nDry run: skipped R2 upload, Instagram publish, and published-history.json.");
      return { url: briefing.story.url };
    }

    if (reelFile?.endsWith(".mp4")) {
      const [url] = await uploadSlides([reelFile], briefing.content.slug);
      const mediaId = await publishReel(url!, briefing.caption);
      await recordPublished(briefing.story.url, briefing.story.region);
      console.log(`Published Instagram reel ${mediaId}`);
      return { url: briefing.story.url, mediaId };
    }

    const urls = await uploadSlides(rendered.files, briefing.content.slug);
    console.log(`Uploaded ${urls.length} file(s).`);
    let mediaId: string;
    if (urls.length === 1) {
      mediaId = await publishImage(urls[0]!, briefing.caption);
    } else {
      try {
        mediaId = await publishCarousel(urls, briefing.caption);
      } catch (err) {
        console.log(`Carousel was rejected (${(err as Error).message}). Publishing the cover slide.`);
        mediaId = await publishImage(urls[0]!, briefing.caption);
      }
    }
    await recordPublished(briefing.story.url, briefing.story.region);
    console.log(`Published Instagram media ${mediaId}`);
    const permalink = await mediaPermalink(mediaId).catch(() => undefined);
    if (permalink) console.log(`Post link: ${permalink}`);
    console.log(`Recorded ${briefing.story.url}`);
    console.log(
      "Story share is not available from the API. On the phone: open this post, Share, Add to story.",
    );
    return { url: briefing.story.url, mediaId };
  };

  if (options.dryRun) return publish();
  return withPublishLock(publish);
}
