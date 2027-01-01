-- DEV ONLY. Removes the demo data of the seller invite tests: every store owned by the invite test numbers 9999900090 to 9999900099
-- ("Invited Demo Store" from supabase/seed/dev_demo_seller_invite.sql, and stores made by hand while following docs/runbooks/seller-invite-test-journey.md).
-- NEVER run in production (refuses without the env.name=dev marker). Idempotent: with nothing to remove it says so and changes nothing.
--
-- How: it calls the REAL api.admin_delete_seller, one store at a time, with a reason and an audit row, as a DEV TEST staff account (an active ops_admin or
-- super_admin whose number is one of the fixed test numbers 99999000xx) that is NOT the store's owner or creator: the function refuses a person who made
-- the store (maker_checker), and the demo admin 9999900003 made "Invited Demo Store", so another test account does the delete. The audit row names that
-- test account. So the rules of that function apply: only a store with NO history (no product, order, money, review, ticket or grievance) is deleted; the application
-- events, bank row, pickup address, document rows and owner role go with it. A store that cannot be deleted is LISTED (reason has_history) and left alone:
-- close it in the admin app instead. It never touches a store owned by any other number.
--
-- Kept on purpose: the login accounts of 9999900090 to 9999900099, so the seed can be run again at once (it re-uses the account). They are harmless
-- (a number with no role). The uploaded KYC files in the private bucket `kyc-documents` are NOT removed (their retention is [VERIFY - counsel] and that
-- bucket is not on the orphan sweep); the script prints how many document rows each deleted store had, so a person can tidy the bucket by hand.
-- The delete audit rows stay (audit is append-only).
-- Needs migrations 0176 and 0304, and at least two dev test staff accounts (on hosted dev 9999900003 and 9999900007 are linked by supabase/seed/dev_demo.sql
-- and by hand).
begin;
select 1 / (case when exists (select 1 from platform.config_value c where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()) then 1 else 0 end) as dev_marker_missing;

do $$
begin
  if to_regprocedure('api.admin_delete_seller(uuid,text,text)') is null then raise exception 'apply migration 0176 first'; end if;
  if (select count(distinct u.id) from auth.users u join identity.staff_membership m on m.user_id = u.id and m.status = 'active' and m.org_scope = 'platform'
        join identity.role r on r.id = m.role_id and r.code in ('ops_admin', 'super_admin') where u.phone like '91999990%') < 2 then
    raise exception 'need two active dev test staff (ops_admin or super_admin, numbers 99999000xx): the store creator cannot delete its own store';
  end if;
end $$;

create temp table res (seller_id uuid, display_name text, status text, documents int, outcome text);
grant all on res to authenticated;

do $$
declare s record; v_admin uuid; v_docs int;
begin
  for s in
    select se.id, se.display_name, se.status
      from parties.seller se join auth.users u on u.id = se.owner_user_id
     where u.phone between '919999900090' and '919999900099'
     order by se.created_at
  loop
    select count(*) into v_docs from parties.seller_document where seller_id = s.id;
    select m.user_id into v_admin
      from identity.staff_membership m join identity.role r on r.id = m.role_id and r.code in ('ops_admin', 'super_admin')
      join auth.users u on u.id = m.user_id
     where m.status = 'active' and m.org_scope = 'platform' and u.phone like '91999990%'
       and m.user_id not in (select owner_user_id from parties.seller where id = s.id union select created_by from parties.seller where id = s.id)
     order by u.phone desc limit 1;
    if v_admin is null then
      insert into res values (s.id, s.display_name, s.status, v_docs, 'kept: no test staff who did not make this store');
      continue;
    end if;
    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
      perform api.admin_delete_seller(s.id, 'Dev demo cleanup (seller invite tests)', 'devinvite-clean-' || s.id::text);
      execute 'reset role';
      insert into res values (s.id, s.display_name, s.status, v_docs, 'deleted');
    exception when others then
      execute 'reset role';
      insert into res values (s.id, s.display_name, s.status, v_docs, 'kept: ' || sqlerrm);
    end;
  end loop;
end $$;

select coalesce((select jsonb_agg(to_jsonb(r) order by r.display_name) from res r), '[]'::jsonb) as removed_or_kept,
       (select count(*) from res where outcome = 'deleted') as deleted_count,
       (select count(*) from res where outcome <> 'deleted') as kept_count;
commit;
