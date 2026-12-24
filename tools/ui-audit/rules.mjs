// UI audit rules: reads every <out>/<app>/<id>/<lang>.<width>.json written by capture.spec.ts and writes
// findings.json (machine) and findings.md (human). A finding = rule, severity, where, evidence.
// Severity: high = broken for the user; medium = clearly wrong; low = polish; review = needs a person's judgement.
//
//   node tools/ui-audit/rules.mjs [--run name]
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const run = args.includes("--run") ? args[args.indexOf("--run") + 1] : "latest";
const OUT = join(import.meta.dirname, "out", run);

function* jsonFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* jsonFiles(p);
    else if (/^[a-z]{2}\.[a-z]+\.json$/.test(name)) yield p; // capture files only: <lang>.<width>.json
  }
}

const MONTHS =
  "January|February|March|April|May|June|July|August|September|October|November|December";
const RULES = [
  {
    id: "page-error",
    severity: "high",
    title: "Script error, console error, unmocked call or error status",
    check: (c) => [
      ...c.pageErrors.map((e) => `page error: ${e.split("\n")[0]}`),
      ...[...new Set(c.consoleErrors.map((e) => e.split("\n")[0]))].map((e) => `console: ${e}`),
      ...c.unmocked.map((n) => `no fixture for ${n}`),
      // a deliberate "unknown page" capture must answer 404; anything else 400+ is a finding
      ...(c.status && c.status >= 400 && !c.entry.id.includes(".unknown")
        ? [`HTTP ${c.status}`]
        : []),
      ...(c.entry.id.includes(".unknown") && c.status !== 404
        ? [`expected 404, got ${c.status}`]
        : []),
    ],
  },
  {
    id: "horizontal-scroll",
    severity: "high",
    title: "Page scrolls sideways",
    check: (c) =>
      c.facts.doc.scrollWidth > c.facts.viewport.w + 1
        ? [`page is ${c.facts.doc.scrollWidth}px wide in a ${c.facts.viewport.w}px window`]
        : [],
  },
  {
    id: "element-overflow",
    severity: "medium",
    title: "Element sticks out past the right edge",
    check: (c) => c.facts.overflowX.slice(0, 5).map((o) => `${o.selector} sticks out ${o.over}px`),
  },
  {
    id: "clipped-text",
    severity: "medium",
    title: "Text cut off with no ellipsis and no way to read it",
    check: (c) => c.facts.clipped.slice(0, 8).map((x) => `"${x.text}"`),
  },
  {
    id: "raw-text",
    severity: "high",
    title: "Developer text on screen (undefined, [object, message key, raw code)",
    check: (c) => {
      const t = c.facts.text;
      const out = [];
      for (const m of t.matchAll(/\bundefined\b|\[object [A-Za-z]+\]|\bNaN\b/g)) out.push(m[0]);
      for (const m of t.matchAll(/(?<![\w@/.-])([a-z][a-zA-Z]+\.){2,}[a-z][a-zA-Z]+(?![\w/.-])/g))
        if (!/\.(com|in|org|net|test|json|tsx?|png|webp)\b/.test(m[0]))
          out.push(`key-like "${m[0]}"`);
      // The bulk upload page lists the CSV column names on purpose.
      if (!/\/products\/import/.test(c.entry.path))
        for (const m of t.matchAll(/\b[a-z]+_[a-z]+(_[a-z]+)*\b/g)) out.push(`code-like "${m[0]}"`);
      return [...new Set(out)].slice(0, 8);
    },
  },
  {
    id: "money-format",
    severity: "medium",
    title: "Money not in Indian format (₹, 1,23,456 grouping)",
    check: (c) => {
      const t = c.facts.text;
      const out = [];
      for (const m of t.matchAll(/₹\s?\d{5,}(?![\d,])/g)) out.push(`no grouping: ${m[0]}`);
      for (const m of t.matchAll(/₹\s?\d{1,3},\d{3},\d{3}/g)) out.push(`western grouping: ${m[0]}`);
      for (const m of t.matchAll(/\bRs\.?\s?\d/g)) out.push(`"Rs": ${m[0]}`);
      for (const m of t.matchAll(/₹\s?[\d,]+\.\d{3,}/g)) out.push(`too many decimals: ${m[0]}`);
      return [...new Set(out)].slice(0, 6);
    },
  },
  {
    id: "date-format",
    severity: "medium",
    title: "Date in US or raw form",
    check: (c) => {
      const t = c.facts.text;
      const out = [];
      for (const m of t.matchAll(new RegExp(`\\b(${MONTHS}) \\d{1,2}, \\d{4}`, "g")))
        out.push(`US order: ${m[0]}`);
      for (const m of t.matchAll(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g)) out.push(`ambiguous: ${m[0]}`);
      for (const m of t.matchAll(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/g)) out.push(`raw ISO: ${m[0]}`);
      return [...new Set(out)].slice(0, 6);
    },
  },
  {
    id: "small-target",
    severity: "medium",
    title: "Tap target smaller than the app minimum",
    check: (c) =>
      c.facts.controls
        .filter(
          (x) =>
            !["input"].includes(x.tag) &&
            (x.box.h < c.minTarget - 0.5 || x.box.w < Math.min(c.minTarget, 24)) &&
            x.box.w > 0,
        )
        .slice(0, 8)
        .map((x) => `${x.tag} "${x.name}" ${x.box.w}x${x.box.h}`),
  },
  {
    id: "headings",
    severity: "medium",
    title: "Heading structure (one h1, no skipped levels)",
    check: (c) => {
      const h = c.facts.headings;
      const out = [];
      const h1 = h.filter((x) => x.level === 1).length;
      if (h1 !== 1) out.push(`${h1} h1 on the page`);
      let prev = 0;
      for (const x of h) {
        if (prev && x.level > prev + 1) out.push(`h${prev} then h${x.level} ("${x.text}")`);
        prev = x.level;
      }
      return out.slice(0, 5);
    },
  },
  {
    id: "primary-count",
    severity: "review",
    title: "More than one primary (filled teal) action visible at once",
    check: (c) => {
      const p = c.facts.controls.filter(
        (x) => x.primary && !x.selected && !x.inDialog && !x.disabled,
      );
      return p.length > 1 ? [`${p.length} primary: ${p.map((x) => `"${x.name}"`).join(", ")}`] : [];
    },
  },
  {
    id: "text-overlap",
    severity: "medium",
    title: "Two pieces of text drawn on top of each other",
    check: (c) =>
      (c.facts.overlaps ?? []).slice(0, 5).map((o) => `"${o.a}" over "${o.b}" by ${o.px}px`),
  },
  {
    id: "layout-shift",
    severity: "medium",
    title: "Layout shift while loading (CLS above 0.1)",
    check: (c) => (c.facts.layoutShift > 0.1 ? [`CLS ${c.facts.layoutShift.toFixed(3)}`] : []),
  },
  {
    id: "images",
    severity: "medium",
    title: "Broken image, image with no size (layout jump) or no alt",
    check: (c) =>
      c.facts.images
        // Seller and admin pictures point at the fake Supabase address of the mocked backend: never loadable there.
        .filter((i) => !/127\.0\.0\.1:54321|^blob:/.test(i.src))
        .flatMap((i) => [
          ...(!i.natural ? [`broken: ${i.src}`] : []),
          ...(!i.hasSize ? [`no width/height or aspect: ${i.src}`] : []),
          ...(i.alt === null ? [`no alt: ${i.src}`] : []),
        ])
        .slice(0, 6),
  },
  {
    id: "small-text",
    severity: "low",
    title: "Text smaller than 12 px",
    check: (c) => c.facts.smallText.slice(0, 6).map((x) => `${x.px}px "${x.text}"`),
  },
  {
    id: "long-lines",
    severity: "low",
    title: "Paragraph lines longer than about 95 characters",
    check: (c) => c.facts.longLines.slice(0, 4).map((x) => `about ${x.chars} chars: "${x.text}"`),
  },
  {
    id: "type-scale",
    severity: "review",
    title: "Many different font sizes on one screen (type scale drift)",
    check: (c) => {
      const n = Object.keys(c.facts.fontSizes).length;
      return n > 8
        ? [
            `${n} sizes: ${Object.keys(c.facts.fontSizes)
              .sort((a, b) => parseFloat(a) - parseFloat(b))
              .join(" ")}`,
          ]
        : [];
    },
  },
  {
    id: "radius-scale",
    severity: "review",
    title: "Many different corner radii on one screen",
    check: (c) => {
      const n = Object.keys(c.facts.radii).length;
      return n > 5 ? [`${n} radii: ${Object.keys(c.facts.radii).join(" ")}`] : [];
    },
  },
];

const captures = [...jsonFiles(OUT)].map((p) => ({
  path: p,
  ...JSON.parse(readFileSync(p, "utf8")),
}));
const findings = [];
for (const c of captures) {
  for (const r of RULES) {
    const evidence = r.check(c);
    if (evidence.length)
      findings.push({
        rule: r.id,
        severity: r.severity,
        title: r.title,
        screen: c.entry.id,
        app: c.entry.app,
        lang: c.lang,
        viewport: c.viewport.name,
        shot: c.path
          .replace(/\.json$/, ".png")
          .slice(OUT.length + 1)
          .replaceAll("\\", "/"),
        evidence,
      });
  }
}

const order = { high: 0, medium: 1, low: 2, review: 3 };
findings.sort(
  (a, b) =>
    order[a.severity] - order[b.severity] ||
    a.rule.localeCompare(b.rule) ||
    a.screen.localeCompare(b.screen),
);
writeFileSync(
  join(OUT, "findings.json"),
  JSON.stringify({ run, captures: captures.length, findings }, null, 1),
);

const lines = [
  `# UI audit findings: ${run}`,
  "",
  `${captures.length} captures, ${findings.length} findings.`,
  "",
];
for (const sev of ["high", "medium", "low", "review"]) {
  const fs = findings.filter((f) => f.severity === sev);
  if (!fs.length) continue;
  lines.push(`## ${sev} (${fs.length})`, "");
  for (const f of fs)
    lines.push(
      `- **${f.rule}** ${f.screen} [${f.lang} ${f.viewport}]: ${f.evidence.join("; ")} (${f.shot})`,
    );
  lines.push("");
}
writeFileSync(join(OUT, "findings.md"), lines.join("\n"));
const count = (s) => findings.filter((f) => f.severity === s).length;
console.log(
  `${captures.length} captures, ${findings.length} findings: high ${count("high")}, medium ${count("medium")}, low ${count("low")}, review ${count("review")}`,
);
