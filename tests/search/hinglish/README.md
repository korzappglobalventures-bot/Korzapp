# Hinglish search evaluation

A 354-query set (`queries.json`) scored against the real search RPC on the 30,000-product synthetic seed
(`supabase/seed/dev_search_load.sql`). It measures what the 9-product golden set cannot: Roman-Hindi nouns,
spelling variants, "X ka/ki Y" material phrases, Devanagari and typos, at catalogue scale.

**Baseline only.** Nothing here tunes the engine. Product titles are generated, so the numbers show relative
weakness by class, not absolute quality for real shoppers. Real queries and real native review come later.

## Judging (independent of the engine)

Each query names a concept (title words, optional `categories`, `related`, `exclude`) and optional modifiers
(material, audience, style). An item must match the concept in its title, else grade 0.
No modifiers: grade 3. With m modifiers and k matched: `1 + floor(2k/m)`. A `related`-only match: grade 1.
A query whose concept has no product in the corpus is reported as "unjudgeable", not as a failure.

## Run

Scratch route (rolls back, writes nothing to the database):

    node apps/worker/_eval_run.mjs <out.json>        # seeds 30k, indexes, runs all queries, ROLLBACK
    node tests/search/hinglish/eval.mjs --results <out.json> [--worst 40] [--min-ndcg 0.7] [--json report.json]

Or `node tests/search/hinglish/eval.mjs --full-sql > run.sql` and run the script in psql.
`--print-sql` prints only the judging statement for an already loaded database.
Unit tests: `npx vitest run tests/search`.

## Baseline (2026-12-16, after search phase 2)

overall NDCG@10 0.744, MRR 0.826, P@10 72.6%, zero-result 5.4%.
By language: hinglish 0.731, Devanagari 0.711, typo 0.944. By kind: noun 0.755, phrase 0.666, mixed 0.824.

Main failure classes: no synonym for dry fruits and staples (badam, kaju, akhrot, khajoor, kishmish, gud, burfi),
household words (parda, belan, kooda dan, pochha, tokri, karahi, ghanta, chunni, churi, paydan, pajeb),
"X ka Y" material phrases where the material word is Hindi (pital, kaanch, mitti, bans), and the same words in Devanagari.
