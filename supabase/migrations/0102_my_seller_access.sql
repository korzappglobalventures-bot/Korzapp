-- 0102_my_seller_access
-- Source: supabase/migrations/0005_seed_rbac.sql (seller_delivery_agent: "Delivery module only"), docs/DBSCHEMA.md 29.1 (C-103). Depends on 0089.
--
-- The seller app should not show a delivery agent the screens the server now refuses (Payments, Products, earnings and the money cards of the dashboard).
-- It needs one cheap fact from the server: is this person ONLY a delivery agent at every seller they belong to?
--   api.my_seller_access() -> { seller_count, agent_only }
--     seller_count   how many sellers the caller belongs to (any role)
--     agent_only     true when the caller belongs to at least one seller and, at none of them, is the owner or holds a role other than seller_delivery_agent
-- This is a display hint only. Every screen's data still comes from functions that apply parties.seller_ids_full() themselves (0089, 0090, 0093, 0098).
set lock_timeout = '5s';

create function api.my_seller_access() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_all uuid[]; v_full uuid[];
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  v_all := coalesce((select api.current_seller_ids()), '{}'::uuid[]);
  v_full := coalesce((select parties.seller_ids_full()), '{}'::uuid[]);
  return jsonb_build_object('seller_count', cardinality(v_all), 'agent_only', cardinality(v_all) > 0 and cardinality(v_full) = 0);
end $$;
revoke all on function api.my_seller_access() from public, anon, service_role;
grant execute on function api.my_seller_access() to authenticated;
