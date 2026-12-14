import { z } from "zod";

const VERSION = () => process.env.GRAPH_API_VERSION?.trim() || "v26.0";
const token = () => {
  const value = process.env.IG_ACCESS_TOKEN?.trim();
  if (!value) throw new Error("IG_ACCESS_TOKEN is not set in .env");
  return value;
};
const userId = () => {
  const value = process.env.IG_USER_ID?.trim();
  if (!value) throw new Error("IG_USER_ID is not set in .env");
  return value;
};

const GraphError = z.object({
  error: z.object({
    message: z.string(),
    type: z.string().optional(),
    code: z.number().optional(),
  }),
});
const IdResponse = z.object({ id: z.string() });
const StatusResponse = z.object({ status_code: z.string() });

const POLL_MS = 3_000;
const POLL_TIMEOUT_MS = 120_000;

function redact(value: string): string {
  return value.replace(/access_token=[^&\s]+/gi, "access_token=REDACTED");
}

async function graph(
  path: string,
  options: { method: "GET" | "POST" | "DELETE"; params: Record<string, string> },
): Promise<unknown> {
  const url = new URL(`https://graph.facebook.com/${VERSION()}/${path.replace(/^\//, "")}`);
  const params = new URLSearchParams({ ...options.params, access_token: token() });
  if (options.method !== "POST") url.search = params.toString();

  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: options.method,
        body: options.method === "POST" ? params : undefined,
        signal: AbortSignal.timeout(90_000),
      });
    } catch (err) {
      lastError = err as Error;
      const transient = /fetch failed|timeout|aborted|ECONNRESET|ENOTFOUND|network/i.test(lastError.message);
      if (!transient || attempt === 3) throw new Error(`Graph network error: ${lastError.message}`);
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
      continue;
    }

    const body: unknown = await response.json().catch(() => null);
    const error = GraphError.safeParse(body);
    if (error.success) {
      const e = error.data.error;
      if ((e.code === 1 || e.code === 2) && attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
        continue;
      }
      throw new Error(`Graph ${e.type ?? "error"} ${e.code ?? ""}: ${e.message}`.replace(/\s+/g, " "));
    }
    if (!response.ok) throw new Error(`Graph HTTP ${response.status}: ${redact(JSON.stringify(body))}`);
    return body;
  }
  throw new Error(`Graph network error: ${lastError?.message ?? "no response"}`);
}

async function waitUntilFinished(containerId: string, timeoutMs = POLL_TIMEOUT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const body = StatusResponse.parse(await graph(containerId, { method: "GET", params: { fields: "status_code" } }));
    if (body.status_code === "FINISHED") return;
    if (body.status_code === "ERROR" || body.status_code === "EXPIRED") {
      throw new Error(`Container ${containerId} returned ${body.status_code}`);
    }
    if (Date.now() > deadline) {
      throw new Error(`Container ${containerId} still ${body.status_code} after ${Math.round(timeoutMs / 1000)}s`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

function sameOpening(live: string, wanted: string): boolean {
  const norm = (value: string) => value.replace(/\s+/g, " ").trim();
  const opening = norm(wanted).slice(0, 70);
  return opening.length > 40 && norm(live).startsWith(opening);
}

/** If a publish request times out after Instagram has already accepted it, return that post. */
async function recoverPublished(caption: string): Promise<string | null> {
  const body = z
    .object({
      data: z.array(z.object({ id: z.string(), caption: z.string().optional() })).default([]),
    })
    .parse(
      await graph(`${userId()}/media`, {
        method: "GET",
        params: { fields: "id,caption", limit: "4" },
      }),
    );
  return body.data.find((item) => item.caption && sameOpening(item.caption, caption))?.id ?? null;
}

async function finishPublish(caption: string, run: () => Promise<string>): Promise<string> {
  try {
    return await run();
  } catch (err) {
    if (!/timeout|aborted/i.test((err as Error).message)) throw err;
    const id = await recoverPublished(caption).catch(() => null);
    if (!id) throw err;
    console.log(`Publish timed out after Instagram accepted the post ${id}`);
    return id;
  }
}

/**
 * Publishes a carousel with a Facebook-login token.
 * Child containers, then the parent, then media_publish. Returns the published media id.
 */
export async function publishCarousel(imageUrls: string[], caption: string): Promise<string> {
  return finishPublish(caption, () => publishCarouselNow(imageUrls, caption));
}

async function publishCarouselNow(imageUrls: string[], caption: string): Promise<string> {
  if (imageUrls.length < 2) throw new Error("Instagram carousels need at least 2 images");

  const children: string[] = [];
  for (const imageUrl of imageUrls) {
    const created = IdResponse.parse(
      await graph(`${userId()}/media`, {
        method: "POST",
        params: { image_url: imageUrl, is_carousel_item: "true" },
      }),
    );
    children.push(created.id);
  }

  for (const id of children) await waitUntilFinished(id);

  const parent = IdResponse.parse(
    await graph(`${userId()}/media`, {
      method: "POST",
      params: {
        media_type: "CAROUSEL",
        children: children.join(","),
        caption,
      },
    }),
  );
  await waitUntilFinished(parent.id);

  const published = IdResponse.parse(
    await graph(`${userId()}/media_publish`, {
      method: "POST",
      params: { creation_id: parent.id },
    }),
  );
  return published.id;
}

/** Publishes one image. Same container-then-publish flow as a carousel, without children. */
export async function publishImage(imageUrl: string, caption: string): Promise<string> {
  return finishPublish(caption, () => publishImageNow(imageUrl, caption));
}

async function publishImageNow(imageUrl: string, caption: string): Promise<string> {
  const created = IdResponse.parse(
    await graph(`${userId()}/media`, {
      method: "POST",
      params: { image_url: imageUrl, caption },
    }),
  );
  await waitUntilFinished(created.id);
  const published = IdResponse.parse(
    await graph(`${userId()}/media_publish`, {
      method: "POST",
      params: { creation_id: created.id },
    }),
  );
  return published.id;
}

/** Public URL of a feed post, used so a story can point people at it. */
export async function mediaPermalink(mediaId: string): Promise<string | undefined> {
  const body = z.object({ permalink: z.string().optional() }).parse(
    await graph(mediaId, { method: "GET", params: { fields: "permalink" } }),
  );
  return body.permalink;
}

async function publishContainer(params: Record<string, string>): Promise<string> {
  const created = IdResponse.parse(await graph(`${userId()}/media`, { method: "POST", params }));
  await waitUntilFinished(created.id, params.media_type === "STORIES" ? 120_000 : POLL_TIMEOUT_MS);
  const published = IdResponse.parse(
    await graph(`${userId()}/media_publish`, {
      method: "POST",
      params: { creation_id: created.id },
    }),
  );
  return published.id;
}

/**
 * Publishes one 9:16 image as a Story. Stories expire after 24 hours.
 * Instagram's API cannot add a link sticker to a specific post. It can mention
 * @tech.indaba, and a tap on that mention opens the profile.
 */
export async function publishStory(imageUrl: string): Promise<string> {
  const mention = JSON.stringify([{ username: "tech.indaba", x: 0.5, y: 0.78 }]);
  try {
    return await publishContainer({ image_url: imageUrl, media_type: "STORIES", user_tags: mention });
  } catch (err) {
    const message = (err as Error).message;
    if (!/user_tags|mention|tag/i.test(message)) throw err;
    console.log("Story mention was rejected, publishing the story without it.");
    return publishContainer({ image_url: imageUrl, media_type: "STORIES" });
  }
}

/** Publishes an MP4 as a Reel and also shares it to the feed. */
export async function publishReel(videoUrl: string, caption: string): Promise<string> {
  const created = IdResponse.parse(
    await graph(`${userId()}/media`, {
      method: "POST",
      params: {
        media_type: "REELS",
        video_url: videoUrl,
        caption,
        share_to_feed: "true",
      },
    }),
  );
  await waitUntilFinished(created.id, 180_000);
  const published = IdResponse.parse(
    await graph(`${userId()}/media_publish`, {
      method: "POST",
      params: { creation_id: created.id },
    }),
  );
  return published.id;
}

const MediaList = z.object({
  data: z.array(z.object({ id: z.string() })).default([]),
});
const CommentNode = z.object({
  id: z.string(),
  text: z.string().optional(),
  username: z.string().optional(),
});
const CommentList = z.object({
  data: z
    .array(
      CommentNode.extend({
        replies: z.object({ data: z.array(CommentNode).default([]) }).optional(),
      }),
    )
    .default([]),
});

export interface AccountComment {
  id: string;
  text: string;
  username: string;
  mediaId: string;
}

/** Recent feed posts and reels on this account. */
export async function recentMedia(limit = 6): Promise<string[]> {
  const body = MediaList.parse(
    await graph(`${userId()}/media`, {
      method: "GET",
      params: { fields: "id", limit: String(limit) },
    }),
  );
  return body.data.map((item) => item.id);
}

/** Comments and replies under one post. */
export async function commentsOn(mediaId: string): Promise<AccountComment[]> {
  const body = CommentList.parse(
    await graph(`${mediaId}/comments`, {
      method: "GET",
      params: { fields: "id,text,username,replies{id,text,username}", limit: "25" },
    }),
  );
  const flat: AccountComment[] = [];
  for (const comment of body.data) {
    const nodes = [comment, ...(comment.replies?.data ?? [])];
    for (const node of nodes) {
      if (!node.text?.trim()) continue;
      flat.push({
        id: node.id,
        text: node.text.trim(),
        username: node.username?.trim() ?? "",
        mediaId,
      });
    }
  }
  return flat;
}

/**
 * Likes a comment or reply on this account's own post.
 * Requires the instagram_manage_engagement permission on a Facebook-login token.
 */
export async function likeComment(commentId: string): Promise<void> {
  await graph(`${userId()}/likes`, {
    method: "POST",
    params: { comment_id: commentId },
  });
}

/** Deletes a post published by this account. */
export async function deleteMedia(mediaId: string): Promise<void> {
  const body = z.object({ success: z.boolean() }).parse(await graph(mediaId, { method: "DELETE", params: {} }));
  if (!body.success) throw new Error(`Instagram did not confirm deletion of ${mediaId}`);
}
