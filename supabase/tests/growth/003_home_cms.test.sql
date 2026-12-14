-- pgTAP: home page CMS, banners and collections (migration 0092, DBSCHEMA C-94).
-- Callers are real (`set local role` + request.jwt.claims). Ids are hex uuids prefixed c85; every count is scoped to fixture ids.
-- The whole file is rolled back.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ============================================================================
-- A. Structure and privileges
-- ============================================================================
select has_table('growth', t::name, 'A. growth.' || t || ' exists') from unnest(array['home_banner', 'collection', 'collection_item']) t;
select is((select relrowsecurity from pg_class where oid = ('growth.' || t)::regclass), true, 'A. RLS is on for growth.' || t)
  from unnest(array['home_banner', 'collection', 'collection_item']) t;
select is(pg_get_userbyid((select relowner from pg_class where oid = ('growth.' || t)::regclass))::text, 'r_growth', 'A. growth.' || t || ' is owned by r_growth')
  from unnest(array['home_banner', 'collection', 'collection_item']) t;
select is(has_table_privilege(r, 'growth.' || t, p), false, 'A. ' || r || ' cannot ' || p || ' growth.' || t)
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['home_banner', 'collection', 'collection_item']) t,
       unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
select ok(p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false), 'A. api.' || p.proname || ' is SECURITY DEFINER, empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and (p.proname like 'cms\_%' or p.proname = 'get_home_content');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, 'A. ' || r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', false), ('service_role', false), ('authenticated', true)) r(rname, expected)
 cross join (values ('api.cms_list_home()'), ('api.cms_get_collection(uuid)'), ('api.cms_find_products(text,int)'),
                    ('api.cms_save_banner(uuid,int,jsonb,text)'), ('api.cms_set_banner_active(uuid,boolean,int,text)'),
                    ('api.cms_reorder_banners(uuid[],text)'), ('api.cms_save_collection(uuid,int,jsonb,text)'),
                    ('api.cms_set_collection_active(uuid,boolean,int,text)'), ('api.cms_reorder_collections(uuid[],text)'),
                    ('api.cms_set_collection_items(uuid,uuid[],int,text)')) f(fn);
select is(has_function_privilege(r, 'api.get_home_content()', 'EXECUTE'), true, 'A. ' || r || ' can read the public home content') from unnest(array['anon', 'authenticated']) r;
select is(has_function_privilege('service_role', 'api.get_home_content()', 'EXECUTE'), false, 'A. service_role cannot');
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where a.grantee = 0 and p.pronamespace = 'api'::regnamespace and (p.proname like 'cms\_%' or p.proname = 'get_home_content')), 0,
          'A. none is executable by PUBLIC');
select is((select public from storage.buckets where id = 'cms-banners'), true, 'A. the cms-banners bucket exists and is public');
select is((select allowed_mime_types from storage.buckets where id = 'cms-banners'), array['image/webp'], 'A. ... webp only');

-- ============================================================================
-- B. Fixtures (as the migrating role)
-- ============================================================================
create temp table res (tag text primary key, r jsonb);
grant all on res to anon, authenticated;

-- e1: platform catalog moderator (has cms.edit). d1: a customer. e2: platform staff WITHOUT cms.edit (finance maker).
insert into auth.users (id, email, phone)
select ('c8500000-0000-7000-8000-0000000000' || u)::uuid, 'pgt-cms-' || u || '@korza.internal', '91999985' || u
  from unnest(array['e1', 'e2', 'd1', 'a1']) u;
insert into identity.user_profile (user_id, display_name)
select ('c8500000-0000-7000-8000-0000000000' || u)::uuid, 'Pgt ' || u || ' Surname' from unnest(array['e1', 'e2', 'd1', 'a1']) u;
insert into identity.staff_membership (id, user_id, org_scope, role_id, status, invited_by)
select gen_random_uuid(), ('c8500000-0000-7000-8000-0000000000' || m.u)::uuid, 'platform', r.id, 'active', 'c8500000-0000-7000-8000-0000000000a1'::uuid
  from (values ('e1', 'catalog_moderator'), ('e2', 'finance_maker')) m(u, code) join identity.role r on r.code = m.code;

insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, home_state_code, status, cod_status, approved_at, approved_by)
values ('c8550000-0000-7000-8000-000000000001', 'c8500000-0000-7000-8000-0000000000a1', 'Cms Shop', 'Cms Shop Pvt Ltd', 'pgt-cms-s1', 'A',
        '08AAAAA8501A1Z5', '08', 'approved', 'enabled', now(), 'c8500000-0000-7000-8000-0000000000e1');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode) values
  ('c8560000-0000-7000-8000-000000000001', 'c8550000-0000-7000-8000-000000000001', 'W1', '{}', '302001');
insert into catalog.category (id, slug, name, path) values ('c8570000-0000-7000-8000-000000000001', 'pgt-cms-cat', 'Cms Test Category', 'pgt-cms-cat');
-- p1, p2 are for sale; p3 is a draft (not for sale)
insert into catalog.product (id, seller_id, category_id, title, hsn_code, status) values
  ('c85d0000-0000-7000-8000-000000000001', 'c8550000-0000-7000-8000-000000000001', 'c8570000-0000-7000-8000-000000000001', 'Cmsfix blue vase', '6913', 'published'),
  ('c85d0000-0000-7000-8000-000000000002', 'c8550000-0000-7000-8000-000000000001', 'c8570000-0000-7000-8000-000000000001', 'Cmsfix green jug', '6913', 'published'),
  ('c85d0000-0000-7000-8000-000000000003', 'c8550000-0000-7000-8000-000000000001', 'c8570000-0000-7000-8000-000000000001', 'Cmsfix draft bowl', '6913', 'draft');
insert into catalog.sku (id, product_id, seller_sku, stock_type, mrp_paise) values
  ('c85a0000-0000-7000-8000-000000000001', 'c85d0000-0000-7000-8000-000000000001', 'CMS1', 'ready', 60000),
  ('c85a0000-0000-7000-8000-000000000002', 'c85d0000-0000-7000-8000-000000000002', 'CMS2', 'ready', 40000),
  ('c85a0000-0000-7000-8000-000000000003', 'c85d0000-0000-7000-8000-000000000003', 'CMS3', 'ready', 40000);
insert into catalog.listing (id, product_id, seller_id, slug, status) values
  ('c85e0000-0000-7000-8000-000000000001', 'c85d0000-0000-7000-8000-000000000001', 'c8550000-0000-7000-8000-000000000001', 'pgt-cms-l1', 'live'),
  ('c85e0000-0000-7000-8000-000000000002', 'c85d0000-0000-7000-8000-000000000002', 'c8550000-0000-7000-8000-000000000001', 'pgt-cms-l2', 'live');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by)
select s, p, m, tstzrange(now() - interval '1 day', null, '[)'), 'c8500000-0000-7000-8000-0000000000e1'
  from (values ('c85a0000-0000-7000-8000-000000000001'::uuid, 50000, 60000), ('c85a0000-0000-7000-8000-000000000002'::uuid, 30000, 40000),
               ('c85a0000-0000-7000-8000-000000000003'::uuid, 30000, 40000)) v(s, p, m);
select inventory.receive_stock(s::uuid, 'c8560000-0000-7000-8000-000000000001', 'c8550000-0000-7000-8000-000000000001', 100, 'c8500000-0000-7000-8000-0000000000e1')
  from unnest(array['c85a0000-0000-7000-8000-000000000001', 'c85a0000-0000-7000-8000-000000000002', 'c85a0000-0000-7000-8000-000000000003']) s;

-- ============================================================================
-- C. Who may write: nobody signed out, not a customer, not staff without cms.edit, not cms.edit at AAL1
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '', true);
select throws_ok($$select api.cms_list_home()$$, 'P0001', 'not_authenticated', 'C. signed out: not_authenticated');
select set_config('request.jwt.claims', '{"sub":"c8500000-0000-7000-8000-0000000000d1","role":"authenticated","aal":"aal2"}'::text, true);
select throws_ok($$select api.cms_list_home()$$, 'P0001', 'forbidden', 'C. a customer cannot list');
select throws_ok($$select api.cms_save_banner(null, null, '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b1.webp","alt_en":"x","link":"/"}', 'k-c-1')$$, 'P0001', 'forbidden', 'C. a customer cannot create a banner');
select throws_ok($$select api.cms_save_collection(null, null, '{"title_en":"x"}', 'k-c-2')$$, 'P0001', 'forbidden', 'C. a customer cannot create a collection');
select set_config('request.jwt.claims', '{"sub":"c8500000-0000-7000-8000-0000000000e2","role":"authenticated","aal":"aal2"}'::text, true);
select throws_ok($$select api.cms_list_home()$$, 'P0001', 'forbidden', 'C. staff without cms.edit cannot list');
select throws_ok($$select api.cms_find_products('vase', 5)$$, 'P0001', 'forbidden', 'C. ... or search products');
select set_config('request.jwt.claims', '{"sub":"c8500000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal1"}'::text, true);
select throws_ok($$select api.cms_list_home()$$, 'P0001', 'forbidden', 'C. cms.edit at AAL1 is refused (platform permissions need AAL2)');
reset role;

-- ============================================================================
-- D. Banners
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c8500000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}'::text, true);
insert into res select 'b1', api.cms_save_banner(null, null,
  '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b1.webp","alt_en":"Diwali pots","alt_hi":"दीवाली के बर्तन","label_en":"Shop pots","link":"/en/c/pots"}', 'k-b-1');
select is((select r ->> 'is_active' from res where tag = 'b1'), 'false', 'D. a new banner starts inactive');
select is((select r ->> 'version' from res where tag = 'b1'), '1', 'D. ... at version 1');
select is((select (r ->> 'position')::int from res where tag = 'b1'), 1, 'D. ... at the end of the order');
select is(api.cms_save_banner(null, null,
  '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b1.webp","alt_en":"Diwali pots","alt_hi":"दीवाली के बर्तन","label_en":"Shop pots","link":"/en/c/pots"}', 'k-b-1') - 'replayed',
  (select r from res where tag = 'b1'), 'D. the same key replays the same body');
select throws_ok($$select api.cms_save_banner(null, null, '{"alt_en":"x","link":"/"}', 'k-b-2')$$, 'P0001', 'banner_incomplete', 'D. no image: banner_incomplete');
select throws_ok($$select api.cms_save_banner(null, null, '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b2.webp","alt_en":"x","link":"javascript:alert(1)"}', 'k-b-3')$$, 'P0001', 'invalid_input', 'D. a javascript: link is refused');
select throws_ok($$select api.cms_save_banner(null, null, '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b2.webp","alt_en":"x","link":"//evil.example"}', 'k-b-4')$$, 'P0001', 'invalid_input', 'D. a protocol-relative link is refused');
select throws_ok($$select api.cms_save_banner(null, null, '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b2.webp","alt_en":"x","link":"http://plain.example"}', 'k-b-5')$$, 'P0001', 'invalid_input', 'D. a plain http link is refused');
select throws_ok($$select api.cms_save_banner(null, null, '{"image_path":"https://evil.example/x.webp","alt_en":"x","link":"/"}', 'k-b-6')$$, 'P0001', 'invalid_input', 'D. an image path outside the bucket shape is refused');
select throws_ok($$select api.cms_save_banner(null, null, '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b2.webp","alt_en":"x","link":"/","color":"red"}', 'k-b-7')$$, 'P0001', 'invalid_input', 'D. an unknown field is refused');
select throws_ok($$select api.cms_save_banner(null, null, '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b2.webp","alt_en":"x","link":"/","starts_at":"2030-02-01T00:00:00Z","ends_at":"2030-01-01T00:00:00Z"}', 'k-b-8')$$, 'P0001', 'invalid_input', 'D. a window that ends before it starts is refused');
select throws_ok($$select api.cms_save_banner(null, null, '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b2.webp","alt_en":"x","link":"/","starts_at":"not a date"}', 'k-b-9')$$, 'P0001', 'invalid_input', 'D. an unreadable date is refused');
-- edit: needs the current version
select throws_ok(format($$select api.cms_save_banner(%L, 7, '{"alt_en":"Changed"}', 'k-b-10')$$, (select r ->> 'id' from res where tag = 'b1')), 'P0001', 'stale_version', 'D. a stale version is refused');
insert into res select 'b1e', api.cms_save_banner((select (r ->> 'id')::uuid from res where tag = 'b1'), 1, '{"alt_en":"Diwali pots 2","label_hi":null}', 'k-b-11');
select is((select r ->> 'alt_en' from res where tag = 'b1e'), 'Diwali pots 2', 'D. an edit changes the field');
select is((select r ->> 'alt_hi' from res where tag = 'b1e'), 'दीवाली के बर्तन', 'D. ... keeps a field that was not in the patch');
select is((select r ->> 'version' from res where tag = 'b1e'), '2', 'D. ... and bumps the version');
select throws_ok(format($$select api.cms_save_banner(%L, 2, '{"alt_en":null}', 'k-b-12')$$, (select r ->> 'id' from res where tag = 'b1')), 'P0001', 'invalid_input', 'D. clearing a required field is refused');
-- a second banner (scheduled in the future) and a third (already ended)
insert into res select 'b2', api.cms_save_banner(null, null,
  '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b2.webp","alt_en":"Future","link":"https://example.com/sale","starts_at":"2099-01-01T00:00:00Z"}', 'k-b-20');
insert into res select 'b3', api.cms_save_banner(null, null,
  '{"image_path":"banners/c8500000-0000-7000-8000-0000000000b3.webp","alt_en":"Ended","link":"/","starts_at":"2000-01-01T00:00:00Z","ends_at":"2000-02-01T00:00:00Z"}', 'k-b-21');
-- activate
insert into res select 'b1a', api.cms_set_banner_active((select (r ->> 'id')::uuid from res where tag = 'b1'), true, 2, 'k-b-30');
select is((select r ->> 'is_active' from res where tag = 'b1a'), 'true', 'D. a banner can be activated');
select is((select r ->> 'live_now' from res where tag = 'b1a'), 'true', 'D. ... and is live now (no window)');
insert into res select 'b2a', api.cms_set_banner_active((select (r ->> 'id')::uuid from res where tag = 'b2'), true, 1, 'k-b-31');
insert into res select 'b3a', api.cms_set_banner_active((select (r ->> 'id')::uuid from res where tag = 'b3'), true, 1, 'k-b-32');
select is((select r ->> 'live_now' from res where tag = 'b2a'), 'false', 'D. an active banner that starts in the future is not live now');
select throws_ok(format($$select api.cms_set_banner_active(%L, false, 1, 'k-b-33')$$, (select r ->> 'id' from res where tag = 'b1')), 'P0001', 'stale_version', 'D. toggling with a stale version is refused');
-- reorder
select throws_ok(format($$select api.cms_reorder_banners(array[%L]::uuid[], 'k-b-40')$$, (select r ->> 'id' from res where tag = 'b1')), 'P0001', 'invalid_input', 'D. a reorder list that misses a banner is refused');
select is((select jsonb_agg(x ->> 'alt_en' order by ord) from jsonb_array_elements(api.cms_reorder_banners(
  array[(select (r ->> 'id')::uuid from res where tag = 'b3'), (select (r ->> 'id')::uuid from res where tag = 'b1'), (select (r ->> 'id')::uuid from res where tag = 'b2')], 'k-b-41') -> 'banners') with ordinality t(x, ord)),
  '["Ended", "Diwali pots 2", "Future"]'::jsonb, 'D. reorder puts the banners in the given order');
reset role;
select is((select count(*)::int from growth.home_banner where created_by = 'c8500000-0000-7000-8000-0000000000e1'), 3, 'D. ... and creates no second row (b1, b2, b3 only)');
select is((select count(*)::int from audit.audit_log where actor_id = 'c8500000-0000-7000-8000-0000000000e1' and action like 'cms.banner.%'), 8, 'D. every banner write is audited');
select is((select count(*)::int from platform.outbox_event where event_type = 'cms.home_changed' and (payload ->> 'target') = 'growth.home_banner'), 8, 'D. ... and tells the storefront (outbox)');

-- ============================================================================
-- E. Collections
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c8500000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}'::text, true);
insert into res select 'c1', api.cms_save_collection(null, null, '{"title_en":"New makers","title_hi":"नए कारीगर"}', 'k-c-10');
insert into res select 'c2', api.cms_save_collection(null, null, '{"title_en":"Deals of the week","kind":"deals"}', 'k-c-11');
select is((select r ->> 'kind' from res where tag = 'c1'), 'curated', 'E. the default kind is curated');
select is((select r ->> 'kind' from res where tag = 'c2'), 'deals', 'E. deals is a kind');
select is((select r ->> 'is_active' from res where tag = 'c1'), 'false', 'E. a new collection starts inactive');
select throws_ok($$select api.cms_save_collection(null, null, '{"title_en":"X","kind":"auto_new_makers"}', 'k-c-12')$$, 'P0001', 'invalid_input', 'E. only curated and deals exist');
select throws_ok($$select api.cms_save_collection(null, null, '{"title_hi":"x"}', 'k-c-13')$$, 'P0001', 'invalid_input', 'E. a title is required');
select throws_ok($$select api.cms_save_collection(null, null, '{"title_en":"X","rule":"newest"}', 'k-c-14')$$, 'P0001', 'invalid_input', 'E. there is no rules field');
-- items
select throws_ok(format($$select api.cms_set_collection_items(%L, array['c85d0000-0000-7000-8000-000000000003']::uuid[], 1, 'k-c-20')$$, (select r ->> 'id' from res where tag = 'c1')),
  'P0001', 'product_unavailable', 'E. a product that is not for sale cannot be added');
select throws_ok(format($$select api.cms_set_collection_items(%L, array['c85d0000-0000-7000-8000-000000000001','c85d0000-0000-7000-8000-000000000001']::uuid[], 1, 'k-c-21')$$, (select r ->> 'id' from res where tag = 'c1')),
  'P0001', 'invalid_input', 'E. the same product twice is refused');
insert into res select 'c1i', api.cms_set_collection_items((select (r ->> 'id')::uuid from res where tag = 'c1'),
  array['c85d0000-0000-7000-8000-000000000002', 'c85d0000-0000-7000-8000-000000000001']::uuid[], 1, 'k-c-22');
select is((select jsonb_agg(i ->> 'title' order by ord) from jsonb_array_elements((select r -> 'items' from res where tag = 'c1i')) with ordinality t(i, ord)),
  '["Cmsfix green jug", "Cmsfix blue vase"]'::jsonb, 'E. the list keeps the editor''s order');
select is((select r ->> 'version' from res where tag = 'c1i'), '2', 'E. setting items bumps the version');
select throws_ok(format($$select api.cms_set_collection_items(%L, array[]::uuid[], 1, 'k-c-23')$$, (select r ->> 'id' from res where tag = 'c1')), 'P0001', 'stale_version', 'E. a stale version is refused');
insert into res select 'c1a', api.cms_set_collection_active((select (r ->> 'id')::uuid from res where tag = 'c1'), true, 2, 'k-c-24');
insert into res select 'c2i', api.cms_set_collection_items((select (r ->> 'id')::uuid from res where tag = 'c2'), array['c85d0000-0000-7000-8000-000000000001']::uuid[], 1, 'k-c-27');
insert into res select 'c2a', api.cms_set_collection_active((select (r ->> 'id')::uuid from res where tag = 'c2'), true, 2, 'k-c-25');
select is((select jsonb_agg(x ->> 'title_en' order by ord) from jsonb_array_elements(api.cms_reorder_collections(
  array[(select (r ->> 'id')::uuid from res where tag = 'c2'), (select (r ->> 'id')::uuid from res where tag = 'c1')], 'k-c-26') -> 'collections') with ordinality t(x, ord)),
  '["Deals of the week", "New makers"]'::jsonb, 'E. collections can be reordered');
select is(jsonb_array_length(api.cms_find_products('cmsfix', 10) -> 'items'), 2, 'E. the product finder lists products for sale only (the draft is not offered)');
select throws_ok($$select api.cms_find_products('a', 10)$$, 'P0001', 'invalid_input', 'E. ... and wants at least 2 characters');
select is(jsonb_array_length(api.cms_find_products('100%_', 10) -> 'items'), 0, 'E. LIKE wildcards in the search text are literal');
reset role;

-- ============================================================================
-- F. Public read: active only, in window, for sale only, empty is fine
-- ============================================================================
set local role anon;
select set_config('request.jwt.claims', '', true);
select is(api.get_home_content() -> 'banners' @> '[{"alt_en":"Diwali pots 2"}]'::jsonb, true, 'F. anon sees the active banner');
select is(api.get_home_content() -> 'banners' @> '[{"alt_en":"Future"}]'::jsonb, false, 'F. ... not one that starts in the future');
select is(api.get_home_content() -> 'banners' @> '[{"alt_en":"Ended"}]'::jsonb, false, 'F. ... not one that has ended');
select is((api.get_home_content() -> 'collections' -> 0 ->> 'title_en'), 'Deals of the week', 'F. collections come in the admin''s order');
select is(((api.get_home_content() -> 'collections') @> '[{"title_en":"New makers"}]'::jsonb), true, 'F. the curated collection is there');
select is((select jsonb_agg(i ->> 'title' order by ord) from jsonb_array_elements((select c -> 'items' from jsonb_array_elements(api.get_home_content() -> 'collections') c where c ->> 'title_en' = 'New makers')) with ordinality t(i, ord)),
  '["Cmsfix green jug", "Cmsfix blue vase"]'::jsonb, 'F. products come in the editor''s order, as live cards');
select is((select c -> 'items' -> 0 ->> 'price_paise' from jsonb_array_elements(api.get_home_content() -> 'collections') c where c ->> 'title_en' = 'New makers'), '30000', 'F. the card has the LIVE price');
reset role;
select is(has_table_privilege('anon', 'growth.home_banner', 'SELECT'), false, 'F. anon still cannot read the table itself');
-- editor deactivates the banner, the vase goes off sale, the second collection has no items
update growth.home_banner set is_active = false where created_by = 'c8500000-0000-7000-8000-0000000000e1' and alt_en = 'Diwali pots 2';
update catalog.listing set status = 'paused' where id = 'c85e0000-0000-7000-8000-000000000001';
set local role anon;
select is(api.get_home_content() -> 'banners' @> '[{"alt_en":"Diwali pots 2"}]'::jsonb, false, 'F. an inactive banner is not in the public read');
select is((select jsonb_agg(i ->> 'title') from jsonb_array_elements((select c -> 'items' from jsonb_array_elements(api.get_home_content() -> 'collections') c where c ->> 'title_en' = 'New makers')) i),
  '["Cmsfix green jug"]'::jsonb, 'F. a product that went off sale drops out of the rail');
select is(api.get_home_content() -> 'collections' @> '[{"title_en":"Deals of the week"}]'::jsonb, false, 'F. an active collection with nothing for sale is left out');
reset role;
update growth.collection set is_active = false where created_by = 'c8500000-0000-7000-8000-0000000000e1';
update growth.home_banner set is_active = false where created_by = 'c8500000-0000-7000-8000-0000000000e1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c8500000-0000-7000-8000-0000000000d1","role":"authenticated"}'::text, true);
select is((select count(*)::int from jsonb_array_elements(api.get_home_content() -> 'collections') c where c ->> 'title_en' in ('New makers', 'Deals of the week')), 0, 'F. an inactive collection is not in the public read (customer)');
select is((select count(*)::int from jsonb_array_elements(api.get_home_content() -> 'banners') b where b ->> 'alt_en' in ('Diwali pots 2', 'Future', 'Ended')), 0, 'F. nothing of ours is public once everything is inactive');
reset role;

-- ============================================================================
-- G. Caps from config (technical, optional)
-- ============================================================================
select is(growth.cms_cap('cms.max_active_banners', 10, 99), 10, 'G. no config row: the default');
insert into platform.config_value (key, scope, value, value_type, valid, created_by, approved_by, reason)
values ('cms.max_active_banners', 'global', '1'::jsonb, 'int', tstzrange(now() - interval '1 hour', null, '[)'),
        'c8500000-0000-7000-8000-0000000000e1', 'c8500000-0000-7000-8000-0000000000e2', 'pgTAP: cap');
select is(growth.cms_cap('cms.max_active_banners', 10, 99), 1, 'G. an approved row is read');
create temp table gv as select r.tag, b.version from res r join growth.home_banner b on b.id = (r.r ->> 'id')::uuid where r.tag in ('b1', 'b2');
grant select on gv to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c8500000-0000-7000-8000-0000000000e1","role":"authenticated","aal":"aal2"}'::text, true);
insert into res select 'g1', api.cms_set_banner_active((select (r ->> 'id')::uuid from res where tag = 'b1'), true, (select version from gv where tag = 'b1'), 'k-g-1');
select throws_ok(format($$select api.cms_set_banner_active(%L, true, (select version from gv where tag = 'b2'), 'k-g-2')$$, (select r ->> 'id' from res where tag = 'b2')), 'P0001', 'too_many_active', 'G. a second active banner over the cap is refused');
reset role;

select * from finish();
rollback;
