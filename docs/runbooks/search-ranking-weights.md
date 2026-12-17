# Turning on search ranking weights

Status 2026-12-17: **no weight is approved, so search ranks by relevance only.** The engine (0142, C-142) is built and tested; what is missing is the client's numbers and counsel's sign-off. Nothing here may be done by a developer alone: the numbers are a business decision (PHASES §15 #73, CLIENT-DECISIONS A 87).

## What the client decides
Four weights, each a whole number from 0 to 100 (percent of the relevance score that the signal may add): `search.rank.weight_stock`, `search.rank.weight_rating`, `search.rank.weight_recency`, `search.rank.weight_delivery`. Optional: K (reviews that give a full rating boost, default 5) and D (days a new listing keeps its boost, default 90). A missing row counts as 0, so a signal the client does not want needs no row.

## What counsel approves
The "How we rank" page text (storefront `/how-we-rank`, English and Hindi, a draft). It must say what the signals are and that Korza does not sell positions in search results. The page reads the approved rows, so it always matches what the engine does.

## Steps
1. The client sends the four numbers (and K, D if changed) in writing.
2. Counsel approves the page text. Hindi wording gets a native read (PHASES §15 #75).
3. Two **different** real staff members create and approve each row in `platform.config_value` (global scope, value type `int`, valid from now, open ended). `approved_by` must differ from `created_by` (a table check). A seed or a migration must not do this in production. On the dev database a one-off seed may be used, never in production.
4. Check before telling anyone: `node tests/search/score.mjs` (golden set) and the Hinglish eval in `tests/search/hinglish/`. The numbers may move; read the lowest-scoring queries, not only the average.
5. Open `/how-we-rank` and check that it now lists exactly the signals with a non-zero weight.
6. Shoppers see the change within about an hour (search pages are cached for a short time).

## Undo
End the row (set its `valid` range to end now) or add a replacement row with value 0, again with two different people. No code change is needed.

## Still open
`compliance.ranking_version` (a record of which ranking was live on which day, PHASES §15 #52) is not built. Build it before the first weight goes live if counsel wants that record.
