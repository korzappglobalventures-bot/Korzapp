-- ============================================================================================================
-- DEV ONLY - never run in production. Needs dev_demo.sql first (the demo shops and their products).
-- Fills diet and material on the demo products, so the diet and material filters on the category, shop and search pages (0283, 0285)
-- have something to show on the development database. Only the two demo shops (demo-annapurna-pantry, demo-rangoli-home-studio) are touched;
-- every value is the real one for that product and is one of the choices the category defines. No demo category defines "gender"
-- (it belongs to clothing, footwear and artificial jewellery), so no demo product gets one.
-- Idempotent: the values are merged into the product's attributes (an existing value of another key is kept, the same key is set again).
-- Same dev guard as dev_demo.sql. No row is created; no status, price or stock changes.
-- ============================================================================================================
do $seed$
declare n int;
begin
perform set_config('lock_timeout', '5s', true);
if not exists (
  select 1 from platform.config_value c
   where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
) then
  raise exception 'dev_demo_attributes.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
    using errcode = 'P0001';
end if;

update catalog.product p
   set attributes = p.attributes || v.attrs
  from (values
    ('demo-annapurna-pantry',     'Besan Ladoo Box 400 g',               '{"diet":"Vegetarian"}'::jsonb),
    ('demo-annapurna-pantry',     'Homemade Mango Pickle',               '{"diet":"Vegetarian"}'::jsonb),
    ('demo-annapurna-pantry',     'Roasted Masala Makhana 100 g',        '{"diet":"Vegetarian"}'::jsonb),
    ('demo-annapurna-pantry',     'Natural Jute Shopping Bag',           '{"material":"Jute"}'::jsonb),
    ('demo-rangoli-home-studio',  'Block Print Cotton Cushion Cover',    '{"material":"Cotton"}'::jsonb),
    ('demo-rangoli-home-studio',  'Brass Diya Set of 4',                 '{"material":"Brass"}'::jsonb),
    ('demo-rangoli-home-studio',  'Hand-carved Sheesham Wood Elephant',  '{"material":"Wood"}'::jsonb),
    ('demo-rangoli-home-studio',  'Hand-painted Blue Pottery Vase',      '{"material":"Ceramic"}'::jsonb),
    ('demo-rangoli-home-studio',  'Personalised Name Plate',             '{"material":"Wood"}'::jsonb)
  ) as v(shop, title, attrs)
  join parties.seller s on s.slug = v.shop
 where p.seller_id = s.id and p.title = v.title and p.status = 'published';
get diagnostics n = row_count;
raise notice 'dev_demo_attributes: % products updated', n;
end
$seed$;
