import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { CarouselContent } from "../templates/carousel.js";
import { renderCarousel } from "./render-carousel.js";

const photo = (file: string) => pathToFileURL(resolve("assets/visuals", file)).href;

/**
 * Facts are from Nvidia's 9 Dec 2026 10-Q, as reported by Reuters.
 * Photos are real and freely licensed (not generated, not wire-service):
 * Stanford, 30 Apr 2026, Anders Eidesvik, CC BY 4.0.
 * Taipei, 9 Nov 2023, Office of the President, Taiwan, CC BY 2.0.
 */
const sample: CarouselContent = {
  slug: "nvidia-huang-10q",
  series: "Nvidia · 10-Q",
  source: "Reuters · 9 Dec",
  cover: {
    eyebrow: "Customer. Probe. Filing.",
    headline: "Huang's affair is now Nvidia's problem.",
    highlight: "Nvidia's problem",
    dek: "He resigned over company-policy violations, came back as CEO, and Nvidia put the relationship in its risk filing.",
    image: photo("huang-stanford.jpg"),
    imageCredit: "Jensen Huang · Anders Eidesvik, CC BY 4.0",
  },
  insights: [
    {
      eyebrow: "The relationship",
      headline: "It was with a customer executive.",
      highlight: "customer",
      body: "Alice Huang used to work at Megaspeed, which bought billions in Nvidia chips and says its business was lawful. Jensen Huang admitted the affair. US officials say she had links to Chinese intelligence. Beijing denies it.",
      image: photo("huang-taipei.jpg"),
      imageCredit: "Jensen Huang · Taiwan Presidential Office, CC BY 2.0",
    },
    {
      eyebrow: "What it cost him",
      stat: "$1",
      headline: "No bonus. No new shares.",
      body: "He forfeited about $189 million in unvested stock when he resigned. His salary is $1. No cash bonus through fiscal 2028. No new equity in the March 2027 pay cycle.",
    },
    {
      eyebrow: "What it cost the stock",
      stat: "-39%",
      headline: "The drop started in October",
      body: "Shares fell about 39% after a New York Times report that US intelligence had flagged a woman close to Huang. A grand jury subpoena over Megaspeed landed in December 2025. This filing rose 2% after hours.",
    },
  ],
  takeaway: {
    eyebrow: "The point",
    headline: "Weak controls, and possible fines.",
    body: "Nvidia says its checks on Megaspeed found no red flags. The same 10-Q warns of possible fines on some Taiwan deliveries, and of weak internal controls. Past results were not restated.",
    cta: "Follow for the filing, not the rumour",
  },
};

const started = performance.now();
const { outDir, files } = await renderCarousel(sample);
const ms = Math.round(performance.now() - started);

console.log(`Rendered ${files.length} slides in ${ms} ms → ${relative(process.cwd(), outDir)}/`);
for (const f of files) console.log(`  ${relative(process.cwd(), f)}`);
