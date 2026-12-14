-- pgTAP: seller identity on the product detail RPCs (migration 0034): api.get_product, api.get_product_by_slug.
-- docs/DESIGN.md 6.2. seller = {id, display_name, slug, gstin, udyam_number, city, state_code}; list_products unchanged.
--
-- Isolation: the hosted dev database may already hold demo seed rows. The first fixture step (rolled back) pauses every
-- live listing and deactivates every category so only this file's rows are visible.
set lock_timeout = '5s';
begin;
set local search_path to extensions, public;
select no_plan();

-- ---------- structure and privileges (unchanged from 0033) ----------
select has_function('api'::name, f.n::name, f.a::name[], 'api.' || f.n || ' exists')
  from (values ('get_product', array['uuid']), ('get_product_by_slug', array['text'])) f(n, a);
select is(pg_get_userbyid(p.proowner)::text, 'postgres', 'api.' || p.proname || ' is owned by the migrating role')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('get_product','get_product_by_slug');
select ok(p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig @> array['search_path=""'], false),
          'api.' || p.proname || ' is still STABLE SECURITY DEFINER with an empty search_path')
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('get_product','get_product_by_slug');
select is(has_function_privilege(r.rname, f.fn, 'EXECUTE'), r.expected, r.rname || ' EXECUTE on ' || f.fn)
  from (values ('anon', true), ('authenticated', true), ('service_role', false)) r(rname, expected)
 cross join (values ('api.get_product(uuid)'), ('api.get_product_by_slug(text)')) f(fn);
select is((select count(*)::int from pg_proc p, aclexplode(p.proacl) a
            where p.pronamespace = 'api'::regnamespace and a.grantee = 0
              and p.proname in ('get_product','get_product_by_slug')),
          0, 'get_product / get_product_by_slug are not executable by PUBLIC');

-- ---------- fixtures (as the migrating role; rolled back) ----------
update catalog.listing  set status = 'paused' where status = 'live';
update catalog.category set active = false where active;

-- SA approved: GSTIN + PAN + Udyam + legal name, active pickup warehouse (Bengaluru) and an inactive one (Mumbai, lower id)
-- SB approved: Udyam only (segment B), no warehouse
-- SD approved: no GSTIN, no Udyam, no warehouse
-- SC suspended: has a GSTIN (must never be reachable)
insert into parties.seller (id, owner_user_id, display_name, legal_name, slug, tax_segment, gstin, pan_enc, pan_last4, udyam_number, home_state_code, status, approved_at, approved_by) values
  ('5e340000-0000-7000-8000-000000000001', '0a340000-0000-7000-8000-000000000001', 'Id Alpha', 'Id Alpha Legal Pvt Ltd', 'c34-id-alpha', 'A', '27AAPFU0939F1ZV', convert_to('AAPFU0939F', 'UTF8'), '939F', 'UDYAM-MH-03-0012345', '27', 'approved', now(), '0a340000-0000-7000-8000-0000000000ff'),
  ('5e340000-0000-7000-8000-000000000002', '0a340000-0000-7000-8000-000000000002', 'Id Beta', null, 'c34-id-beta', 'B', null, null, null, 'UDYAM-KA-03-0054321', '29', 'approved', now(), '0a340000-0000-7000-8000-0000000000ff'),
  ('5e340000-0000-7000-8000-000000000004', '0a340000-0000-7000-8000-000000000004', 'Id Delta', null, 'c34-id-delta', 'B', null, null, null, '   ', '07', 'approved', now(), '0a340000-0000-7000-8000-0000000000ff');
insert into parties.seller (id, owner_user_id, display_name, slug, tax_segment, gstin, home_state_code, status) values
  ('5e340000-0000-7000-8000-000000000003', '0a340000-0000-7000-8000-000000000003', 'Id Gamma', 'c34-id-gamma', 'A', '29ABCDE1234F1Z5', '29', 'suspended');
insert into parties.seller_warehouse (id, seller_id, label, address, pincode, is_pickup, active) values
  ('f3400000-0000-7000-8000-000000000001', '5e340000-0000-7000-8000-000000000001', 'Old Mumbai', '{"line1":"1 Old Rd","city":"Mumbai"}', '400001', true, false),
  ('f3400000-0000-7000-8000-000000000002', '5e340000-0000-7000-8000-000000000001', 'Main Bengaluru', '{"line1":"22 Secret Street","city":"Bengaluru"}', '560001', true, true);

insert into catalog.category (id, parent_id, slug, name, sort_order, active) values
  ('ca340000-0000-7000-8000-000000000001', null, 'c34-root', 'C34 Root', 1, true);
insert into catalog.product (id, seller_id, category_id, brand_id, title, description, attributes, hsn_code, status) values
  ('d3400000-0000-7000-8000-000000000001', '5e340000-0000-7000-8000-000000000001', 'ca340000-0000-7000-8000-000000000001', null, 'Id product one',   null, '{}', '6109', 'published'),
  ('d3400000-0000-7000-8000-000000000002', '5e340000-0000-7000-8000-000000000002', 'ca340000-0000-7000-8000-000000000001', null, 'Id product two',   null, '{}', '6109', 'published'),
  ('d3400000-0000-7000-8000-000000000003', '5e340000-0000-7000-8000-000000000003', 'ca340000-0000-7000-8000-000000000001', null, 'Id product three', null, '{}', '6109', 'published'),
  ('d3400000-0000-7000-8000-000000000004', '5e340000-0000-7000-8000-000000000004', 'ca340000-0000-7000-8000-000000000001', null, 'Id product four',  null, '{}', '6109', 'published');
insert into catalog.sku (id, product_id, seller_sku, variant, stock_type, lead_time_days, mrp_paise, active) values
  ('c3400000-0000-7000-8000-000000000001', 'd3400000-0000-7000-8000-000000000001', 'K1', '{}', 'made_to_order', 3, 100000, true),
  ('c3400000-0000-7000-8000-000000000002', 'd3400000-0000-7000-8000-000000000002', 'K2', '{}', 'made_to_order', 3, 100000, true),
  ('c3400000-0000-7000-8000-000000000003', 'd3400000-0000-7000-8000-000000000003', 'K3', '{}', 'made_to_order', 3, 100000, true),
  ('c3400000-0000-7000-8000-000000000004', 'd3400000-0000-7000-8000-000000000004', 'K4', '{}', 'made_to_order', 3, 100000, true);
insert into catalog.listing (id, product_id, seller_id, slug, status, published_at) values
  ('e3400000-0000-7000-8000-000000000001', 'd3400000-0000-7000-8000-000000000001', '5e340000-0000-7000-8000-000000000001', 'c34-l1', 'live', now() - interval '1 hour'),
  ('e3400000-0000-7000-8000-000000000002', 'd3400000-0000-7000-8000-000000000002', '5e340000-0000-7000-8000-000000000002', 'c34-l2', 'live', now() - interval '2 hours'),
  ('e3400000-0000-7000-8000-000000000003', 'd3400000-0000-7000-8000-000000000003', '5e340000-0000-7000-8000-000000000003', 'c34-l3', 'live', now() - interval '3 hours'),
  ('e3400000-0000-7000-8000-000000000004', 'd3400000-0000-7000-8000-000000000004', '5e340000-0000-7000-8000-000000000004', 'c34-l4', 'live', now() - interval '4 hours');
insert into pricing.price (sku_id, selling_paise, mrp_paise, valid, created_by) values
  ('c3400000-0000-7000-8000-000000000001', 50000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3400000-0000-7000-8000-000000000002', 50000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3400000-0000-7000-8000-000000000003', 50000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001'),
  ('c3400000-0000-7000-8000-000000000004', 50000, 100000, tstzrange(now() - interval '1 day', null, '[)'), '00000000-0000-7000-8000-000000000001');

-- ---------- get_product (anon): approved seller with every identifier ----------
set local role anon;
select is(api.get_product('d3400000-0000-7000-8000-000000000001')->'seller'->>'gstin', '27AAPFU0939F1ZV', 'detail: seller gstin present');
select is(api.get_product('d3400000-0000-7000-8000-000000000001')->'seller'->>'udyam_number', 'UDYAM-MH-03-0012345', 'detail: seller udyam_number present');
select is(api.get_product('d3400000-0000-7000-8000-000000000001')->'seller'->>'city', 'Bengaluru', 'detail: city comes from the active pickup warehouse (inactive Mumbai ignored)');
select is(api.get_product('d3400000-0000-7000-8000-000000000001')->'seller'->>'state_code', '27', 'detail: state_code is the home GST state code');
select is(api.get_product('d3400000-0000-7000-8000-000000000001')->'seller'->>'display_name', 'Id Alpha', 'detail: display_name still present');
select is(api.get_product('d3400000-0000-7000-8000-000000000001')->'seller'->>'slug', 'c34-id-alpha', 'detail: slug still present');
select is(api.get_product('d3400000-0000-7000-8000-000000000001')->'seller'->>'id', '5e340000-0000-7000-8000-000000000001', 'detail: id still present');

-- exact key sets
select is((select array_agg(k order by k collate "C") from jsonb_object_keys(api.get_product('d3400000-0000-7000-8000-000000000001')->'seller') k),
          array['city','display_name','gstin','id','slug','state_code','udyam_number'],
          'detail: seller keys are exactly the allowed set (no pan, bank, phone, owner_user_id, documents, email)');
select is((select array_agg(k order by k collate "C") from jsonb_object_keys(api.get_product('d3400000-0000-7000-8000-000000000001')) k),
          array['attributes','brand','category','category_path','currency','customisation_fields','delivery','description','id','in_stock','is_maker_made','listing_id',
                'max_qty_per_line','media','origin_country','seller','skus','slug','tax_mode','title'],
          'detail: top-level keys are the 0034 set plus delivery (0069) and customisation_fields (0083)');
select ok((api.get_product('d3400000-0000-7000-8000-000000000001')->'seller')::text !~* '(legal|bank|phone|owner|document|0a340000|secret|560001|ifsc|enrol)',
          'detail: seller payload has no legal name, owner id, bank, phone, documents, street or pincode');

-- ---------- absent identifiers are null, keys stay present ----------
select is(api.get_product('d3400000-0000-7000-8000-000000000002')->'seller'->>'gstin', null, 'udyam-only seller: gstin is null');
select is(api.get_product('d3400000-0000-7000-8000-000000000002')->'seller'->>'udyam_number', 'UDYAM-KA-03-0054321', 'udyam-only seller: udyam_number present');
select is(api.get_product('d3400000-0000-7000-8000-000000000002')->'seller'->>'city', null, 'seller without a warehouse: city is null');
select is(api.get_product('d3400000-0000-7000-8000-000000000002')->'seller'->>'state_code', '29', 'udyam-only seller: state_code present');
select is(api.get_product('d3400000-0000-7000-8000-000000000002')->'seller'->'gstin', 'null'::jsonb, 'udyam-only seller: gstin key is present as JSON null');
select is(api.get_product('d3400000-0000-7000-8000-000000000004')->'seller'->>'gstin', null, 'bare seller: gstin null');
select is(api.get_product('d3400000-0000-7000-8000-000000000004')->'seller'->>'udyam_number', null, 'bare seller: blank udyam_number is null');
select is(api.get_product('d3400000-0000-7000-8000-000000000004')->'seller'->>'city', null, 'bare seller: city null');
select is((select array_agg(k order by k collate "C") from jsonb_object_keys(api.get_product('d3400000-0000-7000-8000-000000000004')->'seller') k),
          array['city','display_name','gstin','id','slug','state_code','udyam_number'], 'bare seller: same key set');

-- not approved: nothing is reachable
select throws_ok($$select api.get_product('d3400000-0000-7000-8000-000000000003')$$, 'P0001', 'not_found', 'suspended seller with a GSTIN is not_found');
select throws_ok($$select api.get_product_by_slug('c34-l3')$$, 'P0001', 'not_found', 'by slug: suspended seller is not_found');

-- ---------- get_product_by_slug ----------
select is(api.get_product_by_slug('c34-l1'), api.get_product('d3400000-0000-7000-8000-000000000001'), 'by slug: same payload as get_product');
select is(api.get_product_by_slug('c34-l1')->'seller'->>'gstin', '27AAPFU0939F1ZV', 'by slug: gstin present');
select is(api.get_product_by_slug('c34-l1')->'seller'->>'udyam_number', 'UDYAM-MH-03-0012345', 'by slug: udyam_number present');
select is(api.get_product_by_slug('c34-l1')->'seller'->>'city', 'Bengaluru', 'by slug: city present');
select is((select array_agg(k order by k collate "C") from jsonb_object_keys(api.get_product_by_slug('c34-l1')->'seller') k),
          array['city','display_name','gstin','id','slug','state_code','udyam_number'], 'by slug: seller keys are exactly the allowed set');
select is(api.get_product_by_slug('c34-l2')->'seller'->>'gstin', null, 'by slug: udyam-only seller has null gstin');
select throws_ok($$select api.get_product_by_slug('c34-nope')$$, 'P0001', 'not_found', 'by slug: unknown slug is not_found');
select throws_ok($$select api.get_product_by_slug(null)$$, 'P0001', 'invalid_input', 'by slug: null is invalid_input');
select throws_ok($$select api.get_product(null)$$, 'P0001', 'invalid_input', 'detail: null id is invalid_input');

-- list_products is unchanged: card seller keys stay display_name, id, slug
select is((select array_agg(k order by k collate "C") from jsonb_object_keys((api.list_products()->'items')->0->'seller') k),
          array['display_name','id','slug'], 'list: seller keys are unchanged');
select ok(api.list_products()::text !~* '(gstin|udyam|27AAPFU)', 'list: no GSTIN or Udyam on cards');
reset role;

-- ---------- authenticated sees the same ----------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b3400000-0000-7000-8000-0000000000a1","role":"authenticated"}', true);
select is(api.get_product('d3400000-0000-7000-8000-000000000001')->'seller'->>'gstin', '27AAPFU0939F1ZV', 'authenticated: gstin present');
select is(api.get_product_by_slug('c34-l1')->'seller'->>'city', 'Bengaluru', 'authenticated: by slug city present');
select is((select array_agg(k order by k collate "C") from jsonb_object_keys(api.get_product('d3400000-0000-7000-8000-000000000001')->'seller') k),
          array['city','display_name','gstin','id','slug','state_code','udyam_number'], 'authenticated: seller keys are exactly the allowed set');
select throws_ok($$select api.get_product('d3400000-0000-7000-8000-000000000003')$$, 'P0001', 'not_found', 'authenticated: suspended seller still not_found');
reset role;

-- ---------- identity follows the seller status immediately ----------
update parties.seller set status = 'suspended' where id = '5e340000-0000-7000-8000-000000000001';
set local role anon;
select throws_ok($$select api.get_product('d3400000-0000-7000-8000-000000000001')$$, 'P0001', 'not_found', 'a seller suspended after approval disappears with its identifiers');
reset role;

select * from finish();
rollback;
