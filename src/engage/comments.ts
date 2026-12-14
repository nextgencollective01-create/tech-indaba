import { commentsOn, likeComment, recentMedia } from "../publish/instagram.js";
import { loadSchedulerState, saveSchedulerState, type SchedulerState } from "../schedule/state.js";

const MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"] as const;
const OWN = "tech.indaba";
const MAX_LIKES_PER_PASS = 10;

interface Candidate {
  id: string;
  text: string;
  username: string;
}

function permissionError(err: unknown): boolean {
  const message = (err as Error).message ?? "";
  return /permission|instagram_manage|OAuthException\s+(10|200)\b|\(#(10|200)\)/i.test(message);
}

async function chooseLikes(comments: Candidate[]): Promise<Set<string> | null> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || comments.length === 0) return new Set();
  const allowed = new Set(comments.map((comment) => comment.id));
  const payload = comments.map((comment) => ({ id: comment.id, text: comment.text }));
  const instruction = `You decide which Instagram comments @tech.indaba should like.
Like a comment only when it is clearly positive (praise, thanks, excitement, real agreement) or asks a genuine curious question about the story.
Skip spam, self-promo, insults, complaints, and anything unclear.
Return JSON {"like":["id"]} using only ids from the input.`;

  for (const model of MODELS) {
    const url = new URL(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`);
    url.searchParams.set("key", key);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instruction }] },
          contents: [{ role: "user", parts: [{ text: JSON.stringify(payload) }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: { like: { type: "ARRAY", items: { type: "STRING" } } },
              required: ["like"],
            },
            ...(model.endsWith("lite") ? {} : { thinkingConfig: { thinkingBudget: 0 } }),
          },
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) continue;
      const body = (await response.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const text = body.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
      const parsed = JSON.parse(text) as { like?: string[] };
      return new Set((parsed.like ?? []).filter((id) => allowed.has(id)));
    } catch {
      /* try the next model */
    }
  }
  return null;
}

/** Likes positive comments and genuine questions on recent posts. */
export async function engageComments(state: SchedulerState): Promise<SchedulerState> {
  if (state.likesBlockedUntil && Date.parse(state.likesBlockedUntil) > Date.now()) {
    return state;
  }

  let mediaIds: string[];
  try {
    mediaIds = await recentMedia();
  } catch (err) {
    if (!permissionError(err)) throw err;
    console.log("Comments: token cannot read comments yet. Add instagram_manage_comments, then reconnect.");
    return { ...state, likesBlockedUntil: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString() };
  }

  const seen = new Set(state.likedCommentIds);
  const fresh: Candidate[] = [];
  for (const mediaId of mediaIds) {
    let comments;
    try {
      comments = await commentsOn(mediaId);
    } catch (err) {
      if (permissionError(err)) {
        console.log("Comments: token cannot read comments yet. Add instagram_manage_comments, then reconnect.");
        return { ...state, likesBlockedUntil: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString() };
      }
      console.log(`Comments: skipped media ${mediaId}: ${(err as Error).message}`);
      continue;
    }
    for (const comment of comments) {
      if (seen.has(comment.id)) continue;
      if (comment.username.toLowerCase() === OWN) continue;
      fresh.push(comment);
    }
  }

  if (fresh.length === 0) {
    console.log("Comments: nothing new to review");
    return state.likesBlockedUntil ? { ...state, likesBlockedUntil: undefined } : state;
  }

  const batch = fresh.slice(0, 30);
  const chosen = await chooseLikes(batch);
  if (!chosen) {
    console.log("Comments: classifier unavailable, will retry");
    return state;
  }
  let liked = 0;
  const likedCommentIds = [...state.likedCommentIds];
  for (const comment of batch) {
    if (!chosen.has(comment.id)) {
      likedCommentIds.push(comment.id);
      continue;
    }
    if (liked >= MAX_LIKES_PER_PASS) break;
    try {
      await likeComment(comment.id);
      liked += 1;
      likedCommentIds.push(comment.id);
      console.log(`Liked @${comment.username || "someone"}: ${comment.text.slice(0, 80)}`);
    } catch (err) {
      if (permissionError(err)) {
        console.log("Likes: token is missing instagram_manage_engagement. Reconnect Instagram with that permission.");
        const next = {
          ...state,
          likedCommentIds,
          likesBlockedUntil: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
        };
        await saveSchedulerState(next);
        return next;
      }
      const message = (err as Error).message;
      if (/already liked|duplicate/i.test(message)) {
        likedCommentIds.push(comment.id);
        continue;
      }
      console.log(`Like failed for ${comment.id}: ${message}`);
    }
  }

  const next = { ...state, likedCommentIds, likesBlockedUntil: undefined };
  await saveSchedulerState(next);
  console.log(`Comments: reviewed ${batch.length}, liked ${liked}`);
  return next;
}

const dry = process.argv.includes("--dry");
if (process.argv[1]?.endsWith("comments.ts")) {
  const state = await loadSchedulerState();
  if (dry) {
    const media = await recentMedia().catch((err: Error) => {
      console.log(err.message);
      return [] as string[];
    });
    console.log(`Recent media: ${media.length}`);
  } else {
    await engageComments(state);
  }
}
