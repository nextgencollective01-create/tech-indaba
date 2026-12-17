import { z } from "zod";

export const SLIDE_WIDTH = 1080;
export const SLIDE_HEIGHT = 1350;
export const STORY_WIDTH = 1080;
export const STORY_HEIGHT = 1920;

export const Theme = z.enum(["photo-headline", "editorial-grid", "kinetic-color", "tech-desk"]);
export const PostFormat = z.enum(["single", "carousel", "reel"]);
export const Accent = z.enum(["cobalt", "crimson", "emerald", "amber"]);

const Slide = z.object({
  eyebrow: z.string().min(1).max(28),
  headline: z.string().min(1).max(90),
  highlight: z.string().optional(),
  body: z.string().optional(),
  stat: z.string().max(8).optional(),
});

export const Post = z
  .object({
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    postFormat: PostFormat,
    theme: Theme,
    accent: Accent.optional(),
    series: z.string().min(1).max(28),
    source: z.string().max(40).optional(),
    slides: z.array(Slide).min(1).max(5),
  })
  .refine((post) => (post.postFormat === "single" ? post.slides.length === 1 : post.slides.length >= 4), {
    message: "single posts have 1 slide; carousels and reels have 4 or 5",
  });
export type Post = z.infer<typeof Post>;

export interface SlideHtml {
  name: string;
  html: string;
}

export interface PostAssets {
  fontsCss: string;
  logoMark: string;
  photo?: string;
  photoCredit?: string;
  /** Shown in the photo frame when the story has no image file. */
  logoText?: string;
  photoFit?: "cover" | "contain";
}

const ACCENT: Record<z.infer<typeof Accent>, [string, string]> = {
  cobalt: ["#1D4ED8", "#93C5FD"],
  crimson: ["#DC2626", "#FCA5A5"],
  emerald: ["#059669", "#6EE7B7"],
  amber: ["#F59E0B", "#FDE68A"],
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function headline(text: string, highlight?: string): string {
  const words = text.trim().replace(/\.$/, "").split(/\s+/);
  const last = words.pop() ?? "";
  const paint = (value: string) => {
    let html = escapeHtml(value);
    if (highlight && value.includes(highlight)) html = html.replace(escapeHtml(highlight), `<em>${escapeHtml(highlight)}</em>`);
    return html;
  };
  const lead = words.length > 0 ? `${paint(words.join(" "))} ` : "";
  return `${lead}<span class="keep">${paint(last)}<i class="dot"></i></span>`;
}

function shell(
  assets: PostAssets,
  body: string,
  extraCss: string,
  frame = { width: SLIDE_WIDTH, height: SLIDE_HEIGHT },
): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" />
<link rel="stylesheet" href="${assets.fontsCss}" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${frame.width}px; height: ${frame.height}px; overflow: hidden; }
  body { font-family: Inter, sans-serif; -webkit-font-smoothing: antialiased; }
  img.mark { mix-blend-mode: lighten; display: block; }
  .brand { display: flex; align-items: center; gap: 16px; }
  .series { font: 500 22px/1 "JetBrains Mono", monospace; letter-spacing: 0.08em; text-transform: uppercase; }
  .count { margin-left: auto; font: 400 22px/1 "JetBrains Mono", monospace; }
  h1 { font-weight: 800; letter-spacing: -0.03em; line-height: 0.98; }
  h1 em { font-style: normal; }
  .keep { white-space: nowrap; }
  .dot { display: inline-block; width: 0.16em; height: 0.16em; margin-left: 0.08em; vertical-align: 0.12em; background: currentColor; }
  ${extraCss}
</style></head><body>${body}</body></html>`;
}

function brand(assets: PostAssets, series: string, index: number, total: number, single: boolean): string {
  return `<header class="brand"><img class="mark" src="${assets.logoMark}" width="56" height="56" alt="" />
<span class="series">${escapeHtml(series)}</span>
${single ? "" : `<span class="count">${String(index).padStart(2, "0")} / ${String(total).padStart(2, "0")}</span>`}
</header>`;
}

function photoHeadline(assets: PostAssets, post: Post, index: number): string {
  const slide = post.slides[index]!;
  const css = `
    body { background: #0B0E14; color: #F8FAFC; }
    .bleed { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .scrim { position: absolute; inset: 0; background: linear-gradient(to top, rgba(11,14,20,0.96) 22%, rgba(11,14,20,0.3) 60%, transparent); }
    .brand { position: absolute; top: 48px; left: 64px; right: 64px; z-index: 2; color: #F8FAFC; }
    .copy { position: absolute; left: 64px; right: 64px; bottom: 72px; z-index: 2; }
    .eyebrow { font: 500 22px/1 "JetBrains Mono", monospace; letter-spacing: 0.08em; text-transform: uppercase; color: #F59E0B; }
    h1 { margin-top: 20px; font-size: 64px; max-width: 18ch; }
    h1 em { color: #F59E0B; }
    p { margin-top: 20px; font-size: 30px; line-height: 1.35; font-weight: 500; color: rgba(248,250,252,0.92); }
  `;
  return shell(
    assets,
    `${assets.photo ? `<img class="bleed" src="${assets.photo}" alt="" />` : ""}<div class="scrim"></div>
${brand(assets, post.series, index + 1, post.slides.length, post.postFormat === "single")}
<main class="copy"><div class="eyebrow">${escapeHtml(slide.eyebrow)}</div>
<h1 data-max-lines="3">${headline(slide.headline, slide.highlight)}</h1>
${slide.body ? `<p data-max-lines="4">${escapeHtml(slide.body)}</p>` : ""}</main>`,
    css,
  );
}

function editorial(assets: PostAssets, post: Post, index: number): string {
  const slide = post.slides[index]!;
  const css = `
    body { background: #F4F1EA; color: #111318;
      background-image: linear-gradient(#DCD7CC 1px, transparent 1px), linear-gradient(90deg, #DCD7CC 1px, transparent 1px);
      background-size: 48px 48px; }
    .brand { position: absolute; top: 40px; left: 48px; right: 48px; }
    .frame { position: absolute; top: 140px; left: 64px; right: 64px; height: 620px; overflow: hidden; background: #E7E1D6; border: 1px solid #111318; }
    .frame img { width: 100%; height: 100%; object-fit: ${assets.photoFit ?? "cover"}; display: block; background: #fff; }
    .wordmark { height: 100%; display: flex; align-items: center; justify-content: center; padding: 48px; text-align: center;
      font-size: 108px; font-weight: 800; letter-spacing: -0.05em; line-height: 0.9; }
    .copy { position: absolute; left: 64px; right: 64px; top: 800px; }
    .eyebrow { font: 500 20px/1 "JetBrains Mono", monospace; letter-spacing: 0.08em; text-transform: uppercase; }
    h1 { margin-top: 16px; font-family: "Iowan Old Style", Palatino, Georgia, serif; font-weight: 700; font-size: 64px; letter-spacing: -0.02em; }
    p { margin-top: 20px; font-size: 28px; line-height: 1.35; }
    .credit { position: absolute; left: 64px; bottom: 36px; font: 400 16px/1 "JetBrains Mono", monospace; color: #5c574e; }
  `;
    const frameVisual = assets.photo
      ? `<img src="${assets.photo}" alt="" />`
      : assets.logoText
        ? `<div class="wordmark">${escapeHtml(assets.logoText)}</div>`
        : "";
    return shell(
    assets,
    `${brand(assets, post.series, index + 1, post.slides.length, post.postFormat === "single")}
<figure class="frame">${frameVisual}</figure>
<main class="copy"><div class="eyebrow">${escapeHtml(slide.eyebrow)}</div>
<h1 data-max-lines="3">${headline(slide.headline, slide.highlight)}</h1>
${slide.body ? `<p>${escapeHtml(slide.body)}</p>` : ""}</main>
${assets.photoCredit ? `<div class="credit">${escapeHtml(assets.photoCredit)}</div>` : ""}`,
    css,
  );
}

function kinetic(assets: PostAssets, post: Post, index: number): string {
  const slide = post.slides[index]!;
  const [a, b] = ACCENT[post.accent ?? "cobalt"];
  const css = `
    body { background: linear-gradient(160deg, ${a}, ${b}); color: #F8FAFC; }
    .brand { position: absolute; top: 48px; left: 56px; right: 56px; }
    .copy { position: absolute; left: 56px; right: 56px; top: 180px; }
    .eyebrow { font: 500 22px/1 "JetBrains Mono", monospace; letter-spacing: 0.08em; text-transform: uppercase; }
    h1 { margin-top: 24px; font-size: 80px; line-height: 0.92; text-transform: uppercase; }
    p { margin-top: 28px; font-size: 32px; line-height: 1.35; font-weight: 500; text-transform: none; letter-spacing: -0.02em; }
    .cut { position: absolute; left: 56px; right: 56px; bottom: 72px; height: 420px; object-fit: cover; border: 4px solid #F8FAFC; }
  `;
  return shell(
    assets,
    `${brand(assets, post.series, index + 1, post.slides.length, post.postFormat === "single")}
<main class="copy"><div class="eyebrow">${escapeHtml(slide.eyebrow)}</div>
<h1 data-max-lines="3">${headline(slide.headline, slide.highlight)}</h1>
${slide.body ? `<p data-max-lines="4">${escapeHtml(slide.body)}</p>` : ""}</main>
${assets.photo ? `<img class="cut" src="${assets.photo}" alt="" />` : ""}`,
    css,
  );
}

function techDesk(assets: PostAssets, post: Post, index: number): string {
  const slide = post.slides[index]!;
  const css = `
    body { background: #0B0E14; color: #F8FAFC; }
    .brand { position: absolute; top: 48px; left: 64px; right: 64px; }
    .series, .count { color: #F59E0B; }
    .rule { position: absolute; top: 132px; left: 64px; right: 64px; height: 1px; background: #232B3A; }
    .copy { position: absolute; left: 64px; right: 64px; top: 200px; }
    .eyebrow { font: 500 22px/1 "JetBrains Mono", monospace; letter-spacing: 0.08em; text-transform: uppercase; color: #F59E0B; }
    h1 { margin-top: 24px; font-size: 72px; }
    h1 em, .stat { color: #F59E0B; }
    .stat { margin-top: 36px; font-size: 140px; font-weight: 800; letter-spacing: -0.04em; line-height: 1; }
    p { margin-top: 28px; font-size: 32px; line-height: 1.4; color: rgba(248,250,252,0.78); }
    .rings { position: absolute; right: -120px; bottom: -120px; width: 640px; height: 640px; border: 2px solid #232B3A; border-radius: 50%; }
  `;
  return shell(
    assets,
    `<div class="rings"></div>
${brand(assets, post.series, index + 1, post.slides.length, post.postFormat === "single")}
<div class="rule"></div>
<main class="copy" data-fit><div class="eyebrow">${escapeHtml(slide.eyebrow)}</div>
<h1 data-max-lines="4">${headline(slide.headline, slide.highlight)}</h1>
${slide.stat ? `<div class="stat">${escapeHtml(slide.stat)}</div>` : ""}
${slide.body ? `<p>${escapeHtml(slide.body)}</p>` : ""}</main>`,
    css,
  );
}

const RENDER: Record<z.infer<typeof Theme>, (assets: PostAssets, post: Post, index: number) => string> = {
  "photo-headline": photoHeadline,
  "editorial-grid": editorial,
  "kinetic-color": kinetic,
  "tech-desk": techDesk,
};

/** One 9:16 frame. Text stays clear of the story chrome at the top and the reply bar at the bottom. */
export function buildStory(post: Post, assets: PostAssets): string {
  const checked = Post.parse(post);
  const slide = checked.slides[0]!;
  const frame = { width: STORY_WIDTH, height: STORY_HEIGHT };
  const brandHtml = `<header class="brand"><img class="mark" src="${assets.logoMark}" width="64" height="64" alt="" /><span class="series">${escapeHtml(checked.series)}</span></header>`;
  const copy = `<main class="copy"><div class="eyebrow">${escapeHtml(slide.eyebrow)}</div>
<h1 data-max-lines="6">${headline(slide.headline, slide.highlight)}</h1>
${slide.stat ? `<div class="stat">${escapeHtml(slide.stat)}</div>` : ""}</main>`;

  if (checked.theme === "photo-headline") {
    return shell(
      assets,
      `${assets.photo ? `<img class="bleed" src="${assets.photo}" alt="" />` : ""}<div class="scrim"></div>${brandHtml}${copy}`,
      `body { background:#0B0E14; color:#F8FAFC; }
      .bleed { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
      .scrim { position:absolute; inset:0; background:linear-gradient(to top, rgba(11,14,20,0.96) 28%, rgba(11,14,20,0.28) 58%, transparent); }
      .brand, .copy { position:absolute; left:72px; right:72px; z-index:2; }
      .brand { top:300px; }
      .copy { bottom:380px; }
      .eyebrow { font:500 24px/1 "JetBrains Mono", monospace; letter-spacing:0.08em; text-transform:uppercase; color:#F59E0B; }
      h1 { margin-top:24px; font-size:76px; } h1 em { color:#F59E0B; }`,
      frame,
    );
  }

  if (checked.theme === "editorial-grid") {
    return shell(
      assets,
      `${brandHtml}<figure class="frame">${assets.photo ? `<img src="${assets.photo}" alt="" />` : assets.logoText ? `<div class="wordmark">${escapeHtml(assets.logoText)}</div>` : ""}</figure>${copy}`,
      `body { background:#F4F1EA; color:#111318;
        background-image:linear-gradient(#DCD7CC 1px, transparent 1px), linear-gradient(90deg, #DCD7CC 1px, transparent 1px);
        background-size:54px 54px; }
      .brand { position:absolute; top:300px; left:64px; right:64px; }
      .frame { position:absolute; top:420px; left:64px; right:64px; height:820px; overflow:hidden; background:#E7E1D6; border:1px solid #111318; }
      .frame img { width:100%; height:100%; object-fit:cover; display:block; }
      .copy { position:absolute; left:64px; right:64px; top:1280px; }
      .eyebrow { font:500 22px/1 "JetBrains Mono", monospace; letter-spacing:0.08em; text-transform:uppercase; }
      h1 { margin-top:18px; font-family:"Iowan Old Style", Palatino, Georgia, serif; font-weight:700; font-size:60px; }`,
      frame,
    );
  }

  if (checked.theme === "kinetic-color") {
    const [a, b] = ACCENT[checked.accent ?? "cobalt"];
    return shell(
      assets,
      `${brandHtml}${copy}${assets.photo ? `<img class="cut" src="${assets.photo}" alt="" />` : ""}`,
      `body { background:linear-gradient(165deg, ${a}, ${b}); color:#F8FAFC; }
      .brand { position:absolute; top:300px; left:64px; right:64px; }
      .copy { position:absolute; left:64px; right:64px; top:440px; }
      .eyebrow { font:500 24px/1 "JetBrains Mono", monospace; letter-spacing:0.08em; text-transform:uppercase; }
      h1 { margin-top:20px; font-size:78px; line-height:0.92; text-transform:uppercase; }
      .cut { position:absolute; left:64px; right:64px; bottom:360px; height:560px; object-fit:cover; border:4px solid #F8FAFC; }`,
      frame,
    );
  }

  return shell(
    assets,
    `<div class="rings"></div>${brandHtml}<div class="rule"></div>${copy}${slide.body ? `<p class="dek">${escapeHtml(slide.body)}</p>` : ""}`,
    `body { background:#0B0E14; color:#F8FAFC; }
    .brand { position:absolute; top:320px; left:72px; right:72px; }
    .series { color:#F59E0B; }
    .rule { position:absolute; top:420px; left:72px; right:72px; height:1px; background:#232B3A; }
    .copy { position:absolute; left:72px; right:72px; top:480px; }
    .eyebrow { font:500 24px/1 "JetBrains Mono", monospace; letter-spacing:0.08em; text-transform:uppercase; color:#F59E0B; }
    h1 { margin-top:24px; font-size:76px; }
    h1 em, .stat { color:#F59E0B; }
    .stat { margin-top:36px; font-size:160px; font-weight:800; letter-spacing:-0.04em; line-height:1; }
    .dek { position:absolute; left:72px; right:72px; top:1180px; font-size:32px; line-height:1.4; color:rgba(248,250,252,0.78); }
    .rings { position:absolute; right:-180px; bottom:80px; width:760px; height:760px; border:2px solid #232B3A; border-radius:50%; }`,
    frame,
  );
}

export function buildSlides(post: Post, assets: PostAssets): SlideHtml[] {
  const checked = Post.parse(post);
  return checked.slides.map((_, index) => ({
    name: String(index + 1).padStart(2, "0"),
    html: RENDER[checked.theme](assets, checked, index),
  }));
}
