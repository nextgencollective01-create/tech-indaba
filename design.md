# @tech.indaba — Visual System

Still images are **1080 × 1350 JPEG**. Reels are **1080 × 1920 MP4** (9:16), 5–7 seconds. The `ti.` mark (`assets/logo-mark.png`) sits on every post, top left, and is never recolored.

## Formats

| `postFormat` | When | What ships |
| --- | --- | --- |
| `single` | Breaking news, a founder line, one number. About 60% of posts. | 1 image. Headline only. No "Swipe". |
| `carousel` | A story that needs 4 or 5 steps. About 40% of posts. | 4–5 images. Counter `02 / 05`. |
| `reel` | A kinetic or photo story that should move. | One 5–7s MP4, `media_type=REELS`, `share_to_feed=true`. |

## Themes

The model picks one. The `ti.` badge stays the same.

| Theme | Canvas | Use it when |
| --- | --- | --- |
| `photo-headline` | Full-bleed photo. Scrim `linear-gradient(to top, rgba(11,14,20,0.96) 22%, rgba(11,14,20,0.3) 60%, transparent)`. White headline on the scrim. | A crisp photo of a person, product, or the article hero exists. |
| `editorial-grid` | Cream `#F4F1EA`, 1px grid `#DCD7CC`, ink `#111318`. Serif headlines, framed photo. | Product shots, company news, quieter explainers. |
| `kinetic-color` | One saturated field: Cobalt `#1D4ED8`, Crimson `#DC2626`, Emerald `#059669`, or Amber `#F59E0B`. Oversized type. Optional screenshot cutout. | Launches, bans, fights, anything loud. |
| `tech-desk` | `#0B0E14` with amber `#F59E0B` and hairline reticles. | A number-led deep dive, or no usable photo. |

Photos must be at least 500px on the short side. People and company images come from Wikimedia Commons and are cached in `assets/entities/`. Article heroes come from `og:image` / `twitter:image`.

The sections below are the `tech-desk` spec. The other three themes follow the table above.

Instagram carousels, **1080 × 1350 JPEG**. Dark, precise, engineered, with **one orange signal per slide**.

Written for young people who actually follow tech. Use a real story, name the company and the number, and explain the mechanism in plain sentences. One idea per slide. Cite the outlet and date in `source` (it renders in the footer). Do not invent quotes, and do not use generated photos of real people. A stat slide is for a figure from the story. A photo is only for a picture you have the rights to use.

---

## 1. Logo

The **`ti`** letters are heavy and white, followed by an **orange square period**. They sit inside two thin rings with 8 crosshair ticks (`line` colour on `bg`).

| File                   | Size      | Contents                    | Use                  |
| ---------------------- | --------- | --------------------------- | -------------------- |
| `assets/logo.png`      | 1024×1024 | Full mark, rings included   | Cover, closing       |
| `assets/logo-mark.png` | 480×480   | `ti.` only, padded          | Header, footer       |
| `assets/logo-source.jpg` | 1024×1024 | Original upload           | Rebuild the PNGs from this |

**Placing it cleanly**

- Only on `bg`. Both PNGs have a solid `#0B0E14` background (cleaned of JPEG noise), so they would show as a dark box on cards or photos.
- Always add `mix-blend-mode: lighten`. The logo's background then disappears into the slide, and ring lines behind it stay visible.
- `logo-mark.png` has about 10% built-in padding. To line the letters up with the 72px text margin, place the image **6px left of the margin**: x 66 at 56px, x 68 at 40px.
- Minimum size: mark 40px, full logo 240px. Keep at least 24px of empty space around either.
- Never recolour, stretch, rotate, outline or add a shadow.

---

## 2. Colour

| Token     | Hex                     | Use                                  |
| --------- | ----------------------- | ------------------------------------ |
| `bg`      | `#0B0E14`               | Every slide background               |
| `surface` | `#141923`               | Cards, code blocks                   |
| `line`    | `#232B3A`               | Borders, dividers, rings             |
| `accent`  | `#F59E0B`               | The signal (see section 5)           |
| `text`    | `#F8FAFC`               | Headlines, body                      |
| `muted`   | `rgba(248,250,252,0.6)` | Metadata, counters, "Swipe →"        |

No gradients and no other colours.

---

## 3. Typography

**Inter** for all text and **JetBrains Mono** for labels, numbers and code. Both are self-hosted in `assets/fonts/` and loaded by `fonts.css`.

| Role    | Font  | Size / line height | Weight | Tracking | Rule                     |
| ------- | ----- | ------------------ | ------ | -------- | ------------------------ |
| Display | Inter | 112 / 1.0          | 800    | -0.03em  | Cover only, ≤ 3 lines    |
| H1      | Inter | 72 / 1.05          | 800    | -0.02em  | One per slide, ≤ 3 lines |
| H2      | Inter | 48 / 1.15          | 700    | -0.01em  | Subheads, card titles    |
| Body    | Inter | 34 / 1.4           | 400    | 0        | ≤ 45 words per slide     |
| Eyebrow | Mono  | 22 / 1.2           | 500    | +0.08em  | UPPERCASE, `accent`      |
| Meta    | Mono  | 22 / 1.4           | 400    | 0        | `muted`                  |
| Code    | Mono  | 24 / 1.4           | 400    | 0        | ≤ 14 lines               |

- Nothing smaller than **22px**.
- Sentence case. Left-aligned, except on the cover and closing slides, which are centred.
- **Signature:** Display and H1 headlines end with the orange square instead of a full stop.

---

## 4. Layout

8px spacing unit. Every size and gap is a multiple of 8.

```
 0  ┌────────────────────────────────────────┐
    │ [ti.] AI · WEEKLY             02 / 07  │  Header
    │ ━━━━━━━━━━━━──────────────────────────  │  progress bar, y 140
144 ├────────────────────────────────────────┤
    │                                        │
    │   EYEBROW                              │
    │   Headline in Inter 800■               │  Body
    │   Supporting copy in Inter 400.        │  72px side margins
    │                                        │  936px content width
    │                                        │
1206├────────────────────────────────────────┤  1px line
    │ [ti.] @tech.indaba            Swipe →  │  Footer
1350└────────────────────────────────────────┘
```

| Item            | Value                                         |
| --------------- | --------------------------------------------- |
| Side margins    | 72px                                          |
| Columns         | 6 × 136px with 24px gutters                   |
| Header / footer | 144px each                                    |
| Gaps            | Eyebrow → H1 24 · H1 → body 32 · blocks 48    |
| Cards           | `surface`, 1px `line` border, square corners, 48px padding |

Keep all text inside the 72px margins. The profile grid crops the sides, and Instagram's buttons cover part of the bottom edge.

**Header** (not on the cover or closing slide)
- `logo-mark.png` at 56px (x 66, y 44), then a 24px gap and the eyebrow.
- Slide counter `02 / 07` on the right, in Meta style.
- Progress bar: 4px tall at y 140, 936px wide. The track is `line` and the filled part is `accent` (width = slide number ÷ total).

**Footer**
- 1px `line` rule at y 1206.
- `logo-mark.png` at 40px (x 68), then a 16px gap and `@tech.indaba` in Inter 26/600.
- `Swipe →` on the right in Meta style. Left off the last slide.

---

## 5. Accent (orange)

**About 5% of the slide, with one focal point.**

| ✓ Use for                          | ✗ Never use for                   |
| ---------------------------------- | --------------------------------- |
| The headline's square period       | Body paragraphs                   |
| Eyebrow labels                     | Backgrounds or full cards         |
| One highlighted word or number     | A second highlight on the slide   |
| Progress bar fill                  | Borders or the ring motif         |
| 8px square list markers            | Gradients or tints                |

---

## 6. Ring motif

Reuse the logo's rings as a background graphic: 2 concentric circles and 8 ticks, 2px `line` strokes, no fill.

- Cover: 840px, centred behind the headline. It must stay clear of the top logo and the footer.
- Stat slides: 480px, centred on the number.
- At most one per slide, and always behind the text (`z-index: -1`).

---

## 7. Slide types

| Type    | Structure                                                                  |
| ------- | -------------------------------------------------------------------------- |
| Cover   | `logo.png` 240px top centre, then eyebrow, Display headline, rings behind. With a photo: logo 160px, headline drops to 72px, photo under the copy, no rings |
| Content | Header, eyebrow, H1, body or 2–4 bullets, footer. With a photo: headline 64px and the photo fills the space under the copy |
| List    | Header, H1, then 3–5 rows (`accent` mono number + text, `line` dividers)    |
| Stat    | Header, then centred: number in Inter 800 at 200px (the one accent), H2, body, rings behind the number |
| Code    | Header, H1, `surface` card with code, footer                               |
| Closing | One centred stack: `logo.png` 320px, eyebrow, H1, body, then a `surface` call-to-action card with `@tech.indaba`. No header or footer |

A carousel is a cover, 3–8 content slides and a closing slide, with **10 slides at most**.

---

## 8. Rendering

Implemented in `src/templates/carousel.ts` (HTML) and `src/render/render-carousel.ts` (Playwright). Preview it with `npm run render:test`.

1. Write the slide HTML to `output/<slug>/html/NN.html` and open it with `page.goto("file://…")`. Fonts and logos load by `file://` URL.
2. Viewport `1080×1350`, `deviceScaleFactor: 1`.
3. Wait for `document.fonts.ready`. The render then **fails** if a font or image is missing, a headline is over 3 lines, or content is too tall for its area.
4. `page.screenshot({ type: "jpeg", quality: 92 })` and save it to `output/<slug>/01.jpg` … `05.jpg`.

```css
:root {
  --bg: #0B0E14; --surface: #141923; --line: #232B3A;
  --accent: #F59E0B; --text: #F8FAFC; --muted: rgba(248, 250, 252, 0.6);
}
.dot { /* headline square period */
  display: inline-block; width: 0.18em; height: 0.18em;
  margin-left: 0.06em; background: var(--accent);
}
```
