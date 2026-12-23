// Dev script (not a runtime dependency): renders flat placeholder images for the demo seed
// (supabase/seed/dev_demo.sql, media paths '/demo/<slug>.jpg') into public/demo/.
// Run from apps/storefront: node scripts/generate-demo-images.mjs
// Uses the sharp that ships with Next.js; it is NOT a declared dependency.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const sharp = require("sharp");

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "demo");
mkdirSync(out, { recursive: true });

// Calm earthy tones per category: bg = background, fg = glyph disc, ink = text.
const PALETTE = {
  handicrafts: { bg: "#e9dccb", fg: "#b5651d", ink: "#3d2a14" },
  food: { bg: "#e8e2c4", fg: "#7a8450", ink: "#2f3519" },
  decor: { bg: "#d9e0dc", fg: "#4f7a78", ink: "#1f3534" },
};

const PRODUCTS = [
  ["blue-pottery-vase", "Hand-painted Blue Pottery Vase", "handicrafts"],
  ["brass-diya-set", "Brass Diya Set of 4", "handicrafts"],
  ["sheesham-wood-elephant", "Hand-carved Sheesham Wood Elephant", "handicrafts"],
  ["homemade-mango-pickle", "Homemade Mango Pickle", "food"],
  ["besan-ladoo-box", "Besan Ladoo Box 400 g", "food"],
  ["masala-makhana", "Roasted Masala Makhana 100 g", "food"],
  ["block-print-cushion", "Block Print Cotton Cushion Cover", "decor"],
  ["jute-shopping-bag", "Natural Jute Shopping Bag", "decor"],
  // supabase/seed/dev_demo_customised.sql (the customisation e2e product).
  ["personalised-name-plate", "Personalised Name Plate", "decor"],
];

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function wrap(title, max = 24) {
  const lines = [];
  let cur = "";
  for (const w of title.split(" ")) {
    if ((cur + " " + w).trim().length > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

function svg(title, cat) {
  const c = PALETTE[cat];
  const lines = wrap(title);
  const y0 = 440 - (lines.length - 1) * 22;
  const text = lines
    .map(
      (l, i) =>
        `<text x="400" y="${y0 + i * 44}" text-anchor="middle" font-size="36" font-weight="600" fill="${c.ink}">${esc(l)}</text>`,
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600" font-family="Segoe UI, Arial, Helvetica, sans-serif">
<rect width="800" height="600" fill="${c.bg}"/>
<circle cx="400" cy="230" r="110" fill="${c.fg}"/>
<text x="400" y="272" text-anchor="middle" font-size="120" font-weight="700" fill="#ffffff">${esc(title[0].toUpperCase())}</text>
${text}
<text x="400" y="568" text-anchor="middle" font-size="20" fill="${c.ink}" opacity="0.7">Demo image</text>
</svg>`;
}

for (const [slug, title, cat] of PRODUCTS) {
  const file = join(out, `${slug}.jpg`);
  const buf = await sharp(Buffer.from(svg(title, cat)))
    .jpeg({ quality: 78, mozjpeg: true })
    .toBuffer();
  writeFileSync(file, buf);
  console.log(`${slug}.jpg ${(statSync(file).size / 1024).toFixed(1)} KB`);
}
