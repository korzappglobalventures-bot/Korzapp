-- DEV ONLY. Gives the hosted DEV database the four search-ranking weights the client gave in writing on 2026-12-31
-- (docs/PHASES.md section 15 #73, docs/CLIENT-DECISIONS.md row 87, docs/runbooks/search-ranking-weights.md):
--   "relevance 40%, stock 20%, rating 20%, delivery 15%, recency 5%"
-- search.rank_config() (0142) has NO "relevance" weight: the retrieval/text-match score is always the base score and is never a
-- percent dial; the four real weights (stock, rating, recency, delivery) each add up to that many PERCENT of the base score as an
-- extra boost on top, so the client's four real numbers are used as given: stock 20, rating 20, recency 5, delivery 15 (sum of the
-- boost = 60, i.e. a perfect match on all four signals can push a score up to 1.60x of its relevance score; relevance itself is
-- untouched and always dominates, which already matches the spirit of "40% relevance").
-- NEVER run this in production: going live needs counsel's sign-off on the "How we rank" page text AND two DIFFERENT real staff
-- to create and approve each row through the admin Config screen (CLIENT-DECISIONS A 87) -- a seed or a migration must not do
-- that there. This file is only for testing on the dev database (node tests/search/score.mjs, tests/search/hinglish/).
-- Idempotent: it does nothing for a key that already has a row valid now. The two user ids are fixed fake ids (as the other dev
-- config seeds), created_by differs from approved_by (table check).
do $$
begin
  if not exists (
    select 1 from platform.config_value c
     where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
  ) then
    raise exception 'dev_search_rank_weights.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
      using errcode = 'P0001';
  end if;

  insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
  select k.key, 'global', k.val, 'int', tstzrange(now(), null, '[)'),
         'dede0003-0000-7000-8000-0000000000a1'::uuid, 'dede0003-0000-7000-8000-0000000000a2'::uuid,
         'DEV seed: client numbers 2026-12-31 ("relevance 40%, stock 20%, rating 20%, delivery 15%, recency 5%"), PHASES #73'
    from (values ('search.rank.weight_stock', '20'::jsonb),
                 ('search.rank.weight_rating', '20'::jsonb),
                 ('search.rank.weight_recency', '5'::jsonb),
                 ('search.rank.weight_delivery', '15'::jsonb)) as k(key, val)
   where not exists (
     select 1 from platform.config_value c where c.key = k.key and c.scope = 'global' and c.valid @> now()
   );
end
$$;
