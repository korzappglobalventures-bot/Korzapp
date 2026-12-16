// Pure judging and scoring for the Hinglish eval (no I/O). Used by eval.mjs and judge.test.ts.
// Ground truth never comes from the search engine: a product is judged from its TITLE (and, for a few concepts, its category
// slug) with the word lists in queries.json. See README.md for the grading rules.
import { dcg, gain } from "../metrics.mjs";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole-word, case-insensitive matcher for a list of words/phrases (spaces match any run of spaces). Never matches for an empty list. */
export function wordsRegex(words) {
  if (!words || words.length === 0) return null;
  const alt = [...words]
    .sort((a, b) => b.length - a.length)
    .map((w) => esc(w.toLowerCase()).replace(/\s+/g, "\\s+"))
    .join("|");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}])`, "iu");
}

/** Compile the concept and modifier lists once. */
export function compile(spec) {
  const concepts = new Map();
  for (const [key, c] of Object.entries(spec.concepts)) {
    concepts.set(key, {
      words: wordsRegex(c.words),
      related: wordsRegex(c.related),
      exclude: wordsRegex(c.exclude),
      categories: c.categories ? new Set(c.categories) : null,
    });
  }
  const modifiers = new Map(Object.entries(spec.modifiers).map(([k, w]) => [k, wordsRegex(w)]));
  return { concepts, modifiers };
}

/**
 * Grade one product for one query: 0 = not what was asked for, 3 = exactly it.
 *  - the concept must match (words), restricted to its categories when it names some, and not hit an `exclude` phrase;
 *  - with no modifiers: grade 3; with m modifiers of which k match: 1 + floor(2k/m)  (one modifier: 3 or 1; two: 3, 2 or 1);
 *  - a product that matches only a `related` word (a sibling thing) is grade 1.
 */
export function grade(item, query, compiled) {
  const concept = compiled.concepts.get(query.concept);
  if (!concept) throw new Error(`unknown concept: ${query.concept}`);
  const title = item.title ?? "";
  if (concept.exclude?.test(title)) return 0;
  if (concept.categories && !concept.categories.has(item.category)) return 0;
  if (concept.words?.test(title)) {
    const mods = query.mods ?? [];
    if (mods.length === 0) return 3;
    const hit = mods.filter((m) => {
      const re = compiled.modifiers.get(m);
      if (!re) throw new Error(`unknown modifier: ${m}`);
      return re.test(title);
    }).length;
    return 1 + Math.floor((2 * hit) / mods.length);
  }
  if (concept.related?.test(title)) return 1;
  return 0;
}

/** How many products of the corpus get each grade for this query. corpus = [{ title, category }]. */
export function countGrades(corpus, query, compiled) {
  const n = { 3: 0, 2: 0, 1: 0 };
  for (const item of corpus) {
    const g = grade(item, query, compiled);
    if (g > 0) n[g]++;
  }
  return n;
}

/** Gains of the ideal ranking, best first, at most k of them. */
export function idealGains(n, k) {
  const out = [];
  for (const g of [3, 2, 1]) for (let i = 0; i < n[g] && out.length < k; i++) out.push(gain(g));
  return out;
}

const mean = (xs) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

/** Score one query: grades = the grades of the returned items in rank order. */
export function scoreQuery(grades, n, k = 10) {
  const top = grades.slice(0, k);
  const idealTotal = dcg(idealGains(n, k));
  const first = top.findIndex((g) => g >= 1);
  const best = n[3] > 0 ? 3 : n[2] > 0 ? 2 : n[1] > 0 ? 1 : 0;
  return {
    ndcg: idealTotal === 0 ? 0 : dcg(top.map(gain)) / idealTotal,
    rr: first === -1 ? 0 : 1 / (first + 1),
    // share of the top k that is the best attainable grade (the whole answer, not a near miss)
    precision:
      top.length === 0
        ? 0
        : top.filter((g) => g === best).length / Math.min(k, Math.max(top.length, 1)),
    // rank 1 is the best attainable grade
    atOne: top[0] === best && best > 0 ? 1 : 0,
    best,
    returned: grades.length,
  };
}

/**
 * Score a whole run.
 * @param spec     parsed queries.json
 * @param results  [{ q, items: [{ title, category }] }]
 * @param corpus   [{ title, category }] every searchable product
 */
export function evaluateRun(spec, results, corpus, k = 10) {
  const compiled = compile(spec);
  const byQ = new Map(results.map((r) => [r.q, r.items ?? []]));
  const rows = [];
  const unjudgeable = [];
  for (const query of spec.queries) {
    const n = countGrades(corpus, query, compiled);
    if (n[3] + n[2] + n[1] === 0) {
      unjudgeable.push(query.q);
      continue; // nothing in the corpus answers it: not a search failure
    }
    const items = byQ.get(query.q);
    const grades = (items ?? []).map((it) => grade(it, query, compiled));
    rows.push({
      q: query.q,
      lang: query.lang,
      kind: query.kind,
      missing: items === undefined,
      n,
      grades: grades.slice(0, k),
      titles: (items ?? []).slice(0, 3).map((it) => it.title),
      ...scoreQuery(grades, n, k),
    });
  }
  const group = (key) =>
    Object.fromEntries(
      [...new Set(rows.map((r) => r[key]))].map((v) => [
        v,
        summarise(rows.filter((r) => r[key] === v)),
      ]),
    );
  return {
    overall: summarise(rows),
    byLang: group("lang"),
    byKind: group("kind"),
    rows,
    unjudgeable,
    missing: rows.filter((r) => r.missing).map((r) => r.q),
  };
}

export function summarise(rows) {
  return {
    n: rows.length,
    ndcg: mean(rows.map((r) => r.ndcg)),
    mrr: mean(rows.map((r) => r.rr)),
    precision: mean(rows.map((r) => r.precision)),
    atOne: mean(rows.map((r) => r.atOne)),
    zero: rows.length === 0 ? 0 : rows.filter((r) => r.returned === 0).length / rows.length,
  };
}
