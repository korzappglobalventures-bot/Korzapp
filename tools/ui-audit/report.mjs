// Builds <out>/index.html: every capture as a thumbnail, grouped by app and screen, with its findings beside it.
// Open it in a browser to look at the whole product at once.
//
//   node tools/ui-audit/report.mjs [--run name]
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const run = args.includes("--run") ? args[args.indexOf("--run") + 1] : "latest";
const OUT = join(import.meta.dirname, "out", run);
const { captures, findings } = JSON.parse(readFileSync(join(OUT, "findings.json"), "utf8"));

const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
const byShot = new Map();
for (const f of findings) byShot.set(f.shot, [...(byShot.get(f.shot) ?? []), f]);
const shots = [...new Set(findings.map((f) => f.shot))];
// every capture, also the ones without findings
function* pngs(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* pngs(p);
    else if (n.endsWith(".png")) yield p.slice(OUT.length + 1).replaceAll("\\", "/");
  }
}
const all = [...new Set([...pngs(OUT), ...shots])].sort();

const groups = new Map();
for (const s of all) {
  const [app, id] = s.split("/");
  const key = `${app} / ${id}`;
  groups.set(key, [...(groups.get(key) ?? []), s]);
}

const sevColour = { high: "#b42318", medium: "#b54708", low: "#475467", review: "#6941c6" };
let html = `<!doctype html><meta charset="utf-8"><title>UI audit ${esc(run)}</title>
<style>body{font:14px system-ui;margin:24px;color:#101828}h1{font-size:22px}h2{font-size:16px;margin:28px 0 8px}
.row{display:flex;gap:16px;flex-wrap:wrap}.cap{width:300px}.cap img{width:300px;border:1px solid #d0d5dd;border-radius:6px}
.cap a{color:inherit;text-decoration:none}.f{font-size:12px;margin:4px 0;padding:4px 6px;border-radius:4px;background:#f9fafb}
.sev{font-weight:600}.tag{font-size:12px;color:#475467}</style>
<h1>UI audit: ${esc(run)}</h1><p>${captures} captures, ${findings.length} findings. Click a picture for full size.</p>`;
for (const [key, list] of groups) {
  html += `<h2>${esc(key)}</h2><div class="row">`;
  for (const s of list) {
    const label = s.split("/").pop().replace(".png", "");
    html += `<div class="cap"><a href="${esc(s)}" target="_blank"><img loading="lazy" src="${esc(s)}"></a><div class="tag">${esc(label)}</div>`;
    for (const f of byShot.get(s) ?? [])
      html += `<div class="f"><span class="sev" style="color:${sevColour[f.severity]}">${f.severity}</span> ${esc(f.rule)}: ${esc(f.evidence.join("; "))}</div>`;
    html += `</div>`;
  }
  html += `</div>`;
}
writeFileSync(join(OUT, "index.html"), html);
console.log(`gallery: ${join(OUT, "index.html")}`);
