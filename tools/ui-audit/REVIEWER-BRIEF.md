# Brief for a UI audit reviewer (one area)

You review ONE area of the Korzapp UI from screenshots. Repo: C:\Users\user\Desktop\Korzapp (pnpm monorepo: apps/storefront
Next.js, apps/seller and apps/admin Vite + TanStack Router, packages/ui shared components and tokens). You are READ-ONLY on the
repo: do not edit any file except the one output file named below. Do not run servers or tests, do not touch git.

Inputs (all paths relative to the repo root):
- Your capture list: tools/ui-audit/out/baseline/review-<AREA>.json (each item: shot = png path relative to
  tools/ui-audit/out/baseline/, id, path, lang, vp). Next to each png is a .json with measured facts (controls with boxes,
  headings, clipped text, overflow, font sizes, images, page text).
- Automatic findings: tools/ui-audit/out/baseline/findings.json (filter `shot` to your captures).
- What to check: tools/ui-audit/INVENTORY.md part A (A1 lists and pagination ... A16 page feel).
- The design standard: docs/DESIGN.md and docs/BRAND.md (tokens, type, spacing, targets 44 px / 48 px seller, buttons,
  forms, states, formatting). Missing UI already known: tools/ui-audit/MISSING.md (do not repeat those; you may add evidence).
- Source code of the screens, to name the file and component that causes each problem.

Method:
1. Open EVERY screenshot in your list (Read the png). Look at it as a careful product designer on a phone and a laptop.
2. For each problem: confirm it against the facts json or the source; find the cause in the code.
3. Group findings by ROOT CAUSE: one finding may cover many screens. Prefer the shared fix (packages/ui component or
   token) over per-screen patches.
4. Check each automatic finding for your captures and say whether it is real or a false positive (and why).

Look especially at: positioning and alignment (edges, baselines, grid gutters, card widths), spacing rhythm, visual
hierarchy (one h1, section headers, emphasis), button placement and order (primary place, footer order, duplicates,
thumb reach on phones), pagination and list behaviour (counts, next/previous, empty and last page), forms (label, hint,
error placement, field widths, input types), tables (alignment, number columns, empty cells), dialogs, content formatting
(money with ₹ and Indian grouping, dates en-IN/hi-IN, phone, ids, status chips, raw codes), copy (plain words,
consistent terms, error and empty wording), states (loading skeleton shape, empty, error, forbidden), Hindi layout
(overflow, wrapping, line height), images, consistency with the rest of the app.

Output: write tools/ui-audit/out/baseline/review-<AREA>.findings.json, a JSON array of objects:
{ "id": "<AREA>-<n>", "severity": "high|medium|low", "category": "A1".."A16", "title": "...",
  "screens": ["<capture id>", ...], "shots": ["<png path>", ...up to 3],
  "evidence": "what is wrong, with measured numbers where possible",
  "cause": "file path(s) and component/line", "fix": "concrete change", "shared": true|false,
  "effort": "S|M|L", "kind": "standard|taste", "needsDecision": "none|copy|design|business",
  "fromRule": "<rule id if it confirms an automatic finding, else empty>" }
Also add objects { "falsePositive": "<rule id>", "screens": [...], "why": "..." } for automatic findings that are wrong.
Severity: high = broken or misleading for the user; medium = clearly wrong against DESIGN.md; low = polish.
kind "taste" only when no rule in DESIGN.md/BRAND.md backs it. needsDecision "copy" for wording changes, "business" when
the screen shows a business value or rule.

Final message (short): counts by severity, the 5 most important findings in one line each, and the output path.
