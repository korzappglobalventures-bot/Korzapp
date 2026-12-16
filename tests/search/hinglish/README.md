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

## Baseline (2026-12-16, after search phase 2, before 0154)

overall NDCG@10 0.744, MRR 0.826, P@10 72.6%, zero-result 5.4%.
By language: hinglish 0.731, Devanagari 0.711, typo 0.944. By kind: noun 0.755, phrase 0.666, mixed 0.824.

Main failure classes: no synonym for dry fruits and staples (badam, kaju, akhrot, khajoor, kishmish, gud, burfi),
household words (parda, belan, kooda dan, pochha, tokri, karahi, ghanta, chunni, churi, paydan, pajeb),
"X ka Y" material phrases where the material word is Hindi (pital, kaanch, mitti, bans), and the same words in Devanagari.

## After the Hindi synonym batch (0154, C-154)

overall NDCG@10 0.896, MRR 0.949, P@10 87.5%, zero-result 0.3% (76 queries better, none worse than the same set with correct keys).
The first baseline above (0.744) ran on hosted dev, where 9 old synonym rows held keys from before a phonetic rule changed; with the keys fixed the old set scores 0.737.
By language: hinglish 0.877, Devanagari 0.945, typo 0.924. By kind: noun 0.893, phrase 0.853, mixed 0.824.
Run it with the migration applied inside the same rolled-back transaction:
`node apps/worker/_eval_run.mjs <out.json> 30000 --apply supabase/migrations/0154_search_synonyms_hindi.sql`.

Still weak (not synonym problems): phrases ("rolling pin", "incense sticks", "kooda dan" are split into words before synonyms apply),
exact words that rank the same as their synonyms (chappal / sandal / slipper, thaila / tote bag), and 3-letter prefix noise (dhoop finds dupatta).

## After the engine fix (0155, C-155)

overall NDCG@10 0.923, MRR 0.963, P@10 90.3%, zero-result 0.0% (18 queries better, 2 worse: "purse" and "chai", where the exact word now
ranks first and the judge counts the synonym product as the better answer; see C-155).
By language: hinglish 0.907, Devanagari 0.951, typo 0.981. By kind: noun 0.929, phrase 0.873, mixed 0.843.
Run: `node apps/worker/_eval_run.mjs <out.json> 30000 --apply supabase/migrations/0155_search_engine_fix.sql` (0154 is already on hosted dev).
What is left below 0.6 is mostly cluster ranking where the judge wants a different product than the literal word (thali, lamp, purse, chappal as a
hypernym), and generic words with several meanings.

