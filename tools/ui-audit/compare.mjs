// Verify step of the fix loop: compares an AFTER run against a BEFORE run, capture by capture.
// Reports findings closed and opened (by rule and screen) and layout movement (controls that moved more than 4 px,
// page height change), so a fix shows that it removed its finding and moved only what it meant to move.
// Exit code 1 when any finding was OPENED (a regression), unless --allow-new.
//
//   node tools/ui-audit/compare.mjs --before baseline --after wave1 [--only <capture id prefix>] [--allow-new]
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const before = opt("before", "baseline");
const after = opt("after", "latest");
const only = opt("only", "");
const ROOT = join(import.meta.dirname, "out");
// A run is a name under out/ or a full path to a run folder (a worktree compares against the main checkout's baseline).
const dirOf = (run) => (/[\\/:]/.test(run) ? run : join(ROOT, run));

const load = (run) => {
  const map = new Map();
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/^[a-z]{2}\.[a-z]+\.json$/.test(n)) {
        const j = JSON.parse(readFileSync(p, "utf8"));
        if (only && !j.entry.id.startsWith(only)) continue;
        map.set(`${j.entry.id}|${j.lang}|${j.viewport.name}`, j);
      }
    }
  };
  walk(dirOf(run));
  return map;
};
const findingsOf = (run) => {
  const p = join(dirOf(run), "findings.json");
  const set = new Set();
  if (!existsSync(p)) return set;
  for (const f of JSON.parse(readFileSync(p, "utf8")).findings)
    if (!only || f.screen.startsWith(only))
      set.add(`${f.rule}|${f.screen}|${f.lang}|${f.viewport}`);
  return set;
};

const A = load(before);
const B = load(after);
const fa = findingsOf(before);
const fb = findingsOf(after);
const closed = [...fa].filter((k) => !fb.has(k));
const opened = [...fb].filter((k) => !fa.has(k));

const moved = [];
for (const [key, b] of B) {
  const a = A.get(key);
  if (!a) continue;
  // Controls are matched by name AND occurrence (the 2nd "Review" link to the 2nd one), since names repeat in lists.
  const keyed = (controls) => {
    const seen = new Map();
    return controls.map((c) => {
      const k = `${c.tag}|${c.name}`;
      const i = seen.get(k) ?? 0;
      seen.set(k, i + 1);
      return [`${k}|${i}`, c];
    });
  };
  const byName = new Map(keyed(a.facts.controls).map(([k, c]) => [k, c.box]));
  let n = 0;
  const examples = [];
  for (const [k, c] of keyed(b.facts.controls)) {
    const old = byName.get(k);
    if (!old) continue;
    const d = Math.max(
      Math.abs(old.x - c.box.x),
      Math.abs(old.y - c.box.y),
      Math.abs(old.w - c.box.w),
      Math.abs(old.h - c.box.h),
    );
    if (d > 4) {
      n++;
      if (examples.length < 3) examples.push(`${c.name || c.tag} ${d}px`);
    }
  }
  const dh = b.facts.doc.scrollHeight - a.facts.doc.scrollHeight;
  if (n || Math.abs(dh) > 8)
    moved.push({ capture: key, controlsMoved: n, heightChange: dh, examples });
}

const report = {
  before,
  after,
  captures: {
    before: A.size,
    after: B.size,
    compared: [...B.keys()].filter((k) => A.has(k)).length,
  },
  closed,
  opened,
  moved,
};
writeFileSync(join(dirOf(after), "compare.json"), JSON.stringify(report, null, 1));
console.log(
  `compared ${report.captures.compared} captures: ${closed.length} findings closed, ${opened.length} opened, ${moved.length} captures with layout movement`,
);
for (const o of opened.slice(0, 20)) console.log(`  OPENED ${o}`);
if (opened.length && !args.includes("--allow-new")) process.exitCode = 1;
