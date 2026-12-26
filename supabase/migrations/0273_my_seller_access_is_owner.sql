-- 0273_my_seller_access_is_owner.sql (C-273, owner decision 20 of 2026-12-26, class B): api.my_seller_access says whether the caller is the OWNER of a shop.
-- The seller app used a hint (api.get_my_store `can_edit`) to label the owner-only money actions (payout request, bank change, deposit refund; the server
-- rule is parties.finance_seller(.., owner only): parties.seller.owner_user_id = the caller). This returns that same fact directly.
--   * the 0102 text with two added keys: `is_owner` (the caller owns at least one of their sellers) and `sellers` (one entry per seller the caller belongs to,
--     {seller_id, is_owner}). seller_count and agent_only keep their meaning. A display hint only: the server still refuses a non-owner with `forbidden`.
set lock_timeout = '5s';

create or replace function api.my_seller_access() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_all uuid[]; v_full uuid[]; v_sellers jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_all := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  v_full := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  select coalesce(jsonb_agg(jsonb_build_object('seller_id', s.id, 'is_owner', s.owner_user_id = v_uid) order by s.created_at, s.id), '[]'::jsonb)
    into v_sellers from parties.seller s where s.id = any (v_all);
  return jsonb_build_object('seller_count', cardinality(v_all),
                            'agent_only', cardinality(v_all) > 0 and cardinality(v_full) = 0,
                            'is_owner', exists (select 1 from parties.seller s where s.id = any (v_all) and s.owner_user_id = v_uid),
                            'sellers', v_sellers);
end $$;
