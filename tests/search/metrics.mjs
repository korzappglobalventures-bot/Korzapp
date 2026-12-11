// Pure ranking metrics for the search golden set (no I/O). Used by score.mjs and metrics.test.ts.
// A "run" is the ranked list of listing slugs a query returned; "expected" is [{ slug, grade }] with grade 1..3.

/** Gain for a graded judgement: 2^grade - 1 (so grade 3 = 7, 2 = 3, 1 = 1). Unknown slugs gain 0. */
export function gain(grade) {
  return grade > 0 ? 2 ** grade - 1 : 0;
}

/** Keep the first occurrence of each slug (a repeated slug must not count twice). */
export function dedupe(slugs) {
  return [...new Set(slugs)];
}

/** Reciprocal rank of the first returned slug that has any grade >= 1; 0 if none in the top k. */
export function reciprocalRank(slugs, expected, k = 10) {
  const relevant = new Set(expected.filter((e) => e.grade > 0).map((e) => e.slug));
  const top = dedupe(slugs).slice(0, k);
  for (let i = 0; i < top.length; i++) {
    if (relevant.has(top[i])) return 1 / (i + 1);
  }
  return 0;
}

/** Discounted cumulative gain of a list of gains (rank 1 is discounted by log2(2)). */
export function dcg(gains) {
  return gains.reduce((sum, g, i) => sum + g / Math.log2(i + 2), 0);
}

/** NDCG@k = DCG(actual top k) / DCG(ideal top k). Returns 0 when nothing is expected. */
export function ndcgAtK(slugs, expected, k = 10) {
  const grades = new Map(expected.map((e) => [e.slug, e.grade]));
  const actual = dedupe(slugs)
    .slice(0, k)
    .map((s) => gain(grades.get(s) ?? 0));
  const ideal = expected
    .map((e) => gain(e.grade))
    .sort((a, b) => b - a)
    .slice(0, k);
  const idealDcg = dcg(ideal);
  return idealDcg === 0 ? 0 : dcg(actual) / idealDcg;
}

const mean = (xs) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

/**
 * Score a whole set.
 * @param queries  golden entries [{ q, lang, expected }]
 * @param runs     Map or object: q -> array of returned slugs
 * Queries with expected = [] are "expected zero": excluded from MRR/NDCG, reported separately.
 */
export function evaluate(queries, runs, k = 10) {
  const get = (q) => (runs instanceof Map ? runs.get(q) : runs[q]) ?? null;
  const perQuery = [];
  for (const entry of queries) {
    const returned = get(entry.q);
    const slugs = returned ? dedupe(returned) : [];
    const expectedZero = entry.expected.length === 0;
    perQuery.push({
      q: entry.q,
      lang: entry.lang,
      missing: returned === null, // no result recorded for this query at all
      expectedZero,
      returnedCount: slugs.length,
      top: slugs.slice(0, k),
      rr: expectedZero ? null : reciprocalRank(slugs, entry.expected, k),
      ndcg: expectedZero ? null : ndcgAtK(slugs, entry.expected, k),
    });
  }
  const scored = perQuery.filter((r) => !r.expectedZero);
  const zeroExpected = perQuery.filter((r) => r.expectedZero);
  const byLang = {};
  for (const r of scored) (byLang[r.lang] ??= []).push(r);
  return {
    perQuery,
    mrr: mean(scored.map((r) => r.rr)),
    ndcg: mean(scored.map((r) => r.ndcg)),
    byLang: Object.fromEntries(
      Object.entries(byLang).map(([lang, rs]) => [
        lang,
        { n: rs.length, mrr: mean(rs.map((r) => r.rr)), ndcg: mean(rs.map((r) => r.ndcg)) },
      ]),
    ),
    zeroResultRate:
      perQuery.length === 0
        ? 0
        : perQuery.filter((r) => r.returnedCount === 0).length / perQuery.length,
    // expected-zero queries that returned something (false positives)
    unexpectedResults: zeroExpected.filter((r) => r.returnedCount > 0),
    // expected-non-zero queries that returned nothing
    unexpectedZero: scored.filter((r) => r.returnedCount === 0),
    missing: perQuery.filter((r) => r.missing).map((r) => r.q),
  };
}
