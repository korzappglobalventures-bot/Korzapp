// Merges the automatic findings (findings.json) and the reviewers' findings (review-*.findings.json) of one run into a
// ranked backlog: backlog.json and backlog.md. Rule findings a reviewer marked as false positive are dropped.
// Order: shared fixes (packages/ui, tokens) first, then by severity, then by how many screens a finding covers.
//
//   node tools/ui-audit/backlog.mjs [--run baseline]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const run = args.includes("--run") ? args[args.indexOf("--run") + 1] : "baseline";
const OUT = join(import.meta.dirname, "out", run);

const rules = JSON.parse(readFileSync(join(OUT, "findings.json"), "utf8")).findings;
const reviewFiles = readdirSync(OUT).filter((n) => /^review-.*\.findings\.json$/.test(n));
const reviewed = [];
const falsePositive = new Map(); // rule -> Set(screen)
for (const f of reviewFiles) {
  let items = [];
  try {
    items = JSON.parse(readFileSync(join(OUT, f), "utf8"));
  } catch (e) {
    console.log(`skipping ${f}: ${e.message}`);
    continue;
  }
  const area = f.replace(/^review-|\.findings\.json$/g, "");
  for (const it of items) {
    if (it.falsePositive) {
      const set = falsePositive.get(it.falsePositive) ?? new Set();
      for (const s of it.screens ?? []) set.add(s);
      falsePositive.set(it.falsePositive, set);
    } else reviewed.push({ ...it, area, source: "review" });
  }
}

// Rule findings grouped by rule and evidence pattern, minus reviewer-marked false positives.
const ruleGroups = new Map();
for (const f of rules) {
  if (falsePositive.get(f.rule)?.has(f.screen)) continue;
  if (f.severity === "review") continue; // judged by the reviewers instead
  const key = `${f.rule}|${f.app}`;
  const g = ruleGroups.get(key) ?? {
    id: `rule-${f.rule}-${f.app}`,
    severity: f.severity,
    category: "",
    title: `${f.title} (${f.app})`,
    screens: [],
    shots: [],
    evidence: [],
    area: f.app,
    source: "rule",
    shared: false,
  };
  if (!g.screens.includes(f.screen)) g.screens.push(f.screen);
  if (g.shots.length < 3) g.shots.push(f.shot);
  for (const e of f.evidence)
    if (g.evidence.length < 8 && !g.evidence.includes(e)) g.evidence.push(e);
  ruleGroups.set(key, g);
}
// A rule group already covered by a reviewer finding (fromRule) is folded into it.
const covered = new Set(reviewed.filter((r) => r.fromRule).map((r) => r.fromRule));
const ruleItems = [...ruleGroups.values()].filter(
  (g) => !covered.has(g.id.split("-").slice(1, -1).join("-")),
);

const sev = { high: 0, medium: 1, low: 2 };
const all = [...reviewed, ...ruleItems].sort(
  (a, b) =>
    Number(!!b.shared) - Number(!!a.shared) ||
    (sev[a.severity] ?? 3) - (sev[b.severity] ?? 3) ||
    (b.screens?.length ?? 0) - (a.screens?.length ?? 0),
);
writeFileSync(join(OUT, "backlog.json"), JSON.stringify(all, null, 1));

const count = (s) => all.filter((x) => x.severity === s).length;
const lines = [
  `# UI backlog: ${run}`,
  "",
  `${all.length} items (high ${count("high")}, medium ${count("medium")}, low ${count("low")}); ${all.filter((x) => x.shared).length} are shared fixes.`,
  `Reviewer areas read: ${reviewFiles.length}. Missing UI (class A and B) is listed separately in tools/ui-audit/MISSING.md.`,
  "",
];
const sections = [
  ["Wave 1: shared fixes (packages/ui, tokens, helpers)", (x) => x.shared],
  ["Wave 2: per-area fixes", (x) => !x.shared],
];
for (const [title, test] of sections) {
  const items = all.filter(test);
  if (!items.length) continue;
  lines.push(`## ${title} (${items.length})`, "");
  for (const x of items) {
    const tags = [
      x.severity,
      x.area,
      x.category,
      x.effort && `effort ${x.effort}`,
      x.kind === "taste" && "taste",
      x.needsDecision && x.needsDecision !== "none" && `decision: ${x.needsDecision}`,
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(`- **${x.id}** ${x.title} [${tags}] (${x.screens?.length ?? 0} screens)`);
    const ev = Array.isArray(x.evidence) ? x.evidence.join("; ") : x.evidence;
    if (ev) lines.push(`  - Evidence: ${ev}`);
    if (x.cause) lines.push(`  - Cause: ${x.cause}`);
    if (x.fix) lines.push(`  - Fix: ${x.fix}`);
  }
  lines.push("");
}
writeFileSync(join(OUT, "backlog.md"), lines.join("\n"));
console.log(
  `${all.length} backlog items: high ${count("high")}, medium ${count("medium")}, low ${count("low")}; ${join(OUT, "backlog.md")}`,
);
