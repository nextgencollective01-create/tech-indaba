import { z } from "zod";

const wordCount = (s: string) => s.trim().split(/\s+/).length;

const Headline = z.string().min(1).max(90);
const Body = z.string().min(1).refine((s) => wordCount(s) <= 45, "Body must be 45 words or fewer");
const Eyebrow = z.string().min(1).max(28);

const Insight = z
  .object({
    eyebrow: Eyebrow,
    headline: Headline,
    highlight: z.string().optional(),
    body: Body,
    stat: z.string().max(8).optional(),
    /** file:// or https URL of a photo. The stat is the visual on stat slides, so the two don't combine. */
    image: z.string().optional(),
    /** Who is in the photo, plus the photographer and licence. Required when `image` is set. */
    imageCredit: z.string().max(90).optional(),
  })
  .refine((s) => !s.image || !!s.imageCredit, "A photo needs an imageCredit: person, photographer, licence")
  .refine((s) => !(s.stat && s.highlight), "A stat slide already uses the accent; drop `highlight`")
  .refine((s) => !(s.stat && s.image), "A stat slide is already the visual; drop the photo");

export const CarouselContent = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be kebab-case"),
  series: Eyebrow,
  cover: z.object({
    eyebrow: Eyebrow,
    headline: Headline,
    highlight: z.string().optional(),
    dek: z.string().max(140).optional(),
    image: z.string().optional(),
    imageCredit: z.string().max(90).optional(),
  })
  .refine((c) => !c.image || !!c.imageCredit, "A cover photo needs an imageCredit"),
  /** Shown in the footer. Use the outlet and date, not a URL. */
  source: z.string().min(1).max(40).optional(),
  insights: z.array(Insight).length(3),
  takeaway: z.object({
    eyebrow: Eyebrow,
    headline: Headline,
    body: Body,
    cta: z.string().min(1).max(60),
  }),
});
export type CarouselContent = z.infer<typeof CarouselContent>;
type InsightContent = z.infer<typeof Insight>;

export interface AssetUrls {
  fontsCss: string;
  logo: string;
  logoMark: string;
}

export interface SlideHtml {
  name: string;
  html: string;
}

export const SLIDE_WIDTH = 1080;
export const SLIDE_HEIGHT = 1350;
const HANDLE = "@tech.indaba";

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Escapes the headline, wraps `highlight` in the accent, and swaps a final full stop for the square period. */
function headline(text: string, highlight?: string): string {
  const trimmed = text.trim();
  const endsInOtherPunctuation = /[?!:]$/.test(trimmed);
  let html = escapeHtml(trimmed.replace(/\.$/, ""));

  if (highlight) {
    const needle = escapeHtml(highlight);
    if (!html.includes(needle)) throw new Error(`Highlight "${highlight}" not found in headline "${text}"`);
    html = html.replace(needle, `<span class="accent">${needle}</span>`);
  }
  if (endsInOtherPunctuation) return html;
  const dot = `<span class="dot"></span>`;
  const glued = html.endsWith("</span>")
    ? html.replace(/(\S+)<\/span>$/, `<span class="keep">$1${dot}</span></span>`)
    : html.replace(/(\S+)$/, `<span class="keep">$1${dot}</span>`);
  return glued === html ? `${html}${dot}` : glued;
}

const rings = (size: number) => `
<svg class="rings" width="${size}" height="${size}" viewBox="-380 -380 760 760" aria-hidden="true">
  <g fill="none" stroke="var(--line)" stroke-width="2" vector-effect="non-scaling-stroke">
    <circle r="342" vector-effect="non-scaling-stroke" />
    <circle r="308" vector-effect="non-scaling-stroke" />
    ${[0, 45, 90, 135, 180, 225, 270, 315]
      .map((deg) => {
        const rad = (deg * Math.PI) / 180;
        const [x1, y1, x2, y2] = [275, 275, 375, 375].map((r, i) =>
          (i % 2 === 0 ? Math.cos(rad) : Math.sin(rad)) * r,
        ) as [number, number, number, number];
        return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" vector-effect="non-scaling-stroke" />`;
      })
      .join("\n    ")}
  </g>
</svg>`;

const css = `
:root {
  --bg: #0B0E14; --surface: #141923; --line: #232B3A;
  --accent: #F59E0B; --text: #F8FAFC; --muted: rgba(248, 250, 252, 0.6);
  --margin: 72px;
}
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: ${SLIDE_WIDTH}px; height: ${SLIDE_HEIGHT}px; overflow: hidden; }
body {
  position: relative; background: var(--bg); color: var(--text);
  font-family: Inter, sans-serif; -webkit-font-smoothing: antialiased;
  font-feature-settings: "ss01", "cv11";
}
/* Logo PNGs have a baked-in #0B0E14 square; lighten lets lines and surfaces show through it. */
img.logo { display: block; mix-blend-mode: lighten; }

.display { font-size: 112px; line-height: 1.0; font-weight: 800; letter-spacing: -0.03em; }
.h1 { font-size: 72px; line-height: 1.05; font-weight: 800; letter-spacing: -0.02em; }
.h2 { font-size: 48px; line-height: 1.15; font-weight: 700; letter-spacing: -0.01em; }
.body { font-size: 34px; line-height: 1.4; font-weight: 400; }
.eyebrow {
  font: 500 22px/1.2 "JetBrains Mono", monospace; letter-spacing: 0.08em;
  text-transform: uppercase; color: var(--accent);
}
.meta { font: 400 22px/1.4 "JetBrains Mono", monospace; color: var(--muted); }
.muted { color: var(--muted); }
.accent { color: var(--accent); }
.dot {
  display: inline-block; width: 0.18em; height: 0.18em;
  margin-left: 0.06em; background: var(--accent);
}
.keep { white-space: nowrap; }

.hdr {
  position: absolute; top: 44px; left: calc(var(--margin) - 6px); right: var(--margin);
  height: 56px; display: flex; align-items: center; gap: 24px;
}
.hdr .meta { margin-left: auto; }
.progress { position: absolute; top: 140px; left: var(--margin); width: 936px; height: 4px; background: var(--line); }
.progress i { display: block; height: 100%; background: var(--accent); }

.ftr {
  position: absolute; top: 1206px; bottom: 0; left: var(--margin); right: var(--margin);
  border-top: 1px solid var(--line); display: flex; align-items: center; gap: 16px;
}
.ftr .logo { margin-left: -4px; }
.ftr .handle { font-size: 26px; font-weight: 600; }
.ftr .meta { margin-left: auto; }
.ftr .meta + .meta { margin-left: 24px; }

.region {
  position: absolute; left: var(--margin); right: var(--margin);
  display: flex; flex-direction: column; justify-content: center;
}
.stack { position: relative; z-index: 1; display: flex; flex-direction: column; }
.rings { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: -1; }

.eyebrow + .display, .eyebrow + .h1, .eyebrow + .stat { margin-top: 24px; }
.display + .body, .h1 + .body { margin-top: 32px; }
.h2 + .body { margin-top: 24px; }

/* Cover */
.cover .logo-top { position: absolute; top: 72px; left: 50%; transform: translateX(-50%); }
.cover .region { top: 360px; bottom: 144px; }
.cover .stack { align-items: center; text-align: center; }

/* Insight */
.insight .region { top: 144px; bottom: 144px; padding: 64px 0; }
.stat-slide .stack { align-items: center; text-align: center; }
.stat-wrap { position: relative; margin-top: 24px; }
.stat { position: relative; font-size: 200px; line-height: 1; font-weight: 800; letter-spacing: -0.04em; color: var(--accent); }
.stat-wrap + .h2 { margin-top: 48px; }

/* Takeaway */
.takeaway .region { top: 72px; bottom: 72px; }
.takeaway .stack { align-items: center; text-align: center; }
.takeaway .logo { margin-bottom: 48px; }
.cta {
  margin-top: 64px; padding: 40px 48px; width: 100%;
  background: var(--surface); border: 1px solid var(--line);
  display: flex; align-items: center; justify-content: space-between; gap: 24px; text-align: left;
}
.cta .h2 { font-size: 40px; }
.cta .handle { font: 500 26px/1.2 "JetBrains Mono", monospace; color: var(--accent); white-space: nowrap; }

/* Photos: square frame, full content width, sitting under the copy. */
.visual {
  display: block; width: 100%; object-fit: cover; object-position: center;
  margin-top: 40px; border: 1px solid var(--line);
}
.cover.has-visual .logo-top { top: 40px; }
.cover.has-visual .region { top: 220px; bottom: 152px; justify-content: flex-start; }
.cover.has-visual .display { font-size: 72px; line-height: 1.05; letter-spacing: -0.02em; }
.shot { margin-top: 32px; }
.shot .visual { margin-top: 0; height: 100%; }
.visual-cap { margin-top: 12px; }
.cover.has-visual .shot { width: 100%; }
.cover.has-visual .visual { height: 420px; object-position: center 18%; }
.insight.has-visual .region { justify-content: flex-start; padding: 40px 0 0; }
.insight.has-visual .h1 { font-size: 64px; }
.insight.has-visual .visual { height: 420px; object-position: center 18%; }
`;

function page(assets: AssetUrls, kind: string, inner: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<link rel="stylesheet" href="${assets.fontsCss}" />
<style>${css}</style>
</head>
<body class="${kind}">
${inner}
</body>
</html>`;
}

function header(assets: AssetUrls, series: string, index: number, total: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `
<header class="hdr">
  <img class="logo" src="${assets.logoMark}" width="56" height="56" alt="" />
  <span class="eyebrow">${escapeHtml(series)}</span>
  <span class="meta">${pad(index)} / ${pad(total)}</span>
</header>
<div class="progress"><i style="width: ${((index / total) * 100).toFixed(2)}%"></i></div>`;
}

const footer = (assets: AssetUrls, source?: string) => `
<footer class="ftr">
  <img class="logo" src="${assets.logoMark}" width="40" height="40" alt="" />
  <span class="handle">${HANDLE}</span>
  ${source ? `<span class="meta">${escapeHtml(source)}</span>` : ""}
  <span class="meta">Swipe →</span>
</footer>`;

function photo(src?: string, credit?: string): string {
  if (!src) return "";
  return `<figure class="shot">
  <img class="visual" src="${escapeHtml(src)}" alt="${escapeHtml(credit ?? "")}" />
  ${credit ? `<figcaption class="meta visual-cap">${escapeHtml(credit)}</figcaption>` : ""}
</figure>`;
}

function coverSlide(c: CarouselContent, assets: AssetUrls): string {
  const { cover } = c;
  const logoSize = cover.image ? 160 : 240;
  return page(
    assets,
    cover.image ? "cover has-visual" : "cover",
    `
<img class="logo logo-top" src="${assets.logo}" width="${logoSize}" height="${logoSize}" alt="${HANDLE}" />
<main class="region">
  ${cover.image ? "" : rings(840)}
  <div class="stack" data-fit>
    <span class="eyebrow">${escapeHtml(cover.eyebrow)}</span>
    <h1 class="display" data-max-lines="3">${headline(cover.headline, cover.highlight)}</h1>
    ${cover.dek ? `<p class="body muted" data-max-lines="3">${escapeHtml(cover.dek)}</p>` : ""}
    ${photo(cover.image, cover.imageCredit)}
  </div>
</main>
${footer(assets, c.source)}`,
  );
}

function insightSlide(c: CarouselContent, s: InsightContent, index: number, total: number, assets: AssetUrls): string {
  const content = s.stat
    ? `
  <div class="stack" data-fit>
    <span class="eyebrow">${escapeHtml(s.eyebrow)}</span>
    <div class="stat-wrap">${rings(480)}<div class="stat">${escapeHtml(s.stat)}</div></div>
    <h2 class="h2" data-max-lines="3">${escapeHtml(s.headline)}</h2>
    <p class="body muted">${escapeHtml(s.body)}</p>
  </div>`
    : `
  <div class="stack" data-fit>
    <span class="eyebrow">${escapeHtml(s.eyebrow)}</span>
    <h1 class="h1" data-max-lines="3">${headline(s.headline, s.highlight)}</h1>
    <p class="body">${escapeHtml(s.body)}</p>
    ${photo(s.image, s.imageCredit)}
  </div>`;

  return page(
    assets,
    ["insight", s.stat ? "stat-slide" : "", s.image ? "has-visual" : ""].filter(Boolean).join(" "),
    `${header(assets, c.series, index, total)}
<main class="region">${content}
</main>
${footer(assets, c.source)}`,
  );
}

function takeawaySlide(c: CarouselContent, assets: AssetUrls): string {
  const { takeaway } = c;
  return page(
    assets,
    "takeaway",
    `
<main class="region">
  <div class="stack" data-fit>
    <img class="logo" src="${assets.logo}" width="320" height="320" alt="${HANDLE}" />
    <span class="eyebrow">${escapeHtml(takeaway.eyebrow)}</span>
    <h1 class="h1" data-max-lines="3">${headline(takeaway.headline)}</h1>
    <p class="body muted">${escapeHtml(takeaway.body)}</p>
    ${c.source ? `<p class="meta" style="margin-top: 32px">${escapeHtml(c.source)}</p>` : ""}
    <div class="cta">
      <span class="h2">${escapeHtml(takeaway.cta)}</span>
      <span class="handle">${HANDLE}</span>
    </div>
  </div>
</main>`,
  );
}

/** Builds the five slides (cover, three insights, takeaway) as standalone HTML documents. */
export function buildCarousel(input: CarouselContent, assets: AssetUrls): SlideHtml[] {
  const c = CarouselContent.parse(input);
  const total = 5;
  const slides = [
    coverSlide(c, assets),
    ...c.insights.map((s, i) => insightSlide(c, s, i + 2, total, assets)),
    takeawaySlide(c, assets),
  ];
  return slides.map((html, i) => ({ name: String(i + 1).padStart(2, "0"), html }));
}
