-- ============================================================================================================
-- DEV ONLY - never run in production.
-- Korza category tree and category attributes (owner request 2026-12-26): 32 new categories under 17 top-level groups, a Hindi
-- name for each, and the attribute fields a seller fills in for each category (food: FSSAI number, veg mark, net quantity,
-- shelf life; clothes: fabric, fit; electronics: warranty; and so on).
--
-- WHY A SEED AND NOT A MIGRATION: which categories open, which attributes are required and the wording are the client's
-- decisions (PHASES section 15 #60 stays open; 0072 says "which attributes each category needs is the client's decision").
-- A migration would also run in production and in CI. When the client approves the list, turn this file into a migration.
--
-- WHAT IT DOES NOT TOUCH: `restricted` stays false everywhere, and `required_licences` is set ONLY to {fssai} on the 8 packaged food categories
-- (grocery, dairy, snacks, sweets, beverages, bakery, dry fruits, packaged food). FSSAI is the SHOP's licence: the seller enters it once in the seller app
-- (Settings > Licences), staff verify it, and `catalog.product_gaps` (0279) asks for it only while the shop has none on file. Every OTHER required licence and
-- the restricted flag still block "send for review" (the per-licence check exists for FSSAI only), so none is set here. HSN rates, GST and commission are not
-- seeded (client and CA). Existing categories (home-decor, food-and-snacks, handicrafts, rider-walk-test) keep their products, slugs, names and status; they
-- only get a sort position and, where empty, a Hindi name. Nothing is deactivated.
--
-- Hindi names and Hindi attribute labels (label_hi, migration 0277) are a DRAFT for a native read (docs/hindi-review/hindi-strings-categories.csv).
-- Needs migrations 0250, 0277 and 0278. The stored enum choice stays English; only its display word is Hindi (enum_values_hi).
--
-- Idempotent: every insert is `on conflict do nothing`, so a re-run changes nothing that exists and never overwrites a change
-- staff made in admin Catalog governance. One DO block on purpose (a SQL editor may split a script and drop temp tables).
-- Run: supabase db query --linked -f supabase/seed/dev_catalog_categories.sql
-- ============================================================================================================
do $seed$
declare
  r record;
  v_id uuid;
  v_parent uuid;
  v_path text;
  v_pass int;
  n_cat int := 0;
  n_attr int := 0;
begin
  perform set_config('lock_timeout', '5s', true);

  -- DEV GUARD (same marker as dev_demo.sql, see supabase/seed/README.md)
  if not exists (
    select 1 from platform.config_value c
     where c.key = 'env.name' and c.scope = 'global' and c.value = '"dev"'::jsonb and c.valid @> now()
  ) then
    raise exception 'dev_catalog_categories.sql refused: this database has no env.name=dev marker (DEV ONLY seed)'
      using errcode = 'P0001';
  end if;

  -- The three existing groups this seed hangs children under must exist (dev_demo.sql or an earlier setup made them).
  for r in select s from unnest(array['food-and-snacks', 'home-decor', 'handicrafts']) s loop
    if not exists (select 1 from catalog.category c where c.slug = r.s) then
      raise exception 'seed: the existing category % is missing', r.s using errcode = 'P0001';
    end if;
  end loop;

  -- ===== new categories (parents first; a parent is the slug of an existing or earlier row) =====
  create temp table _cat (slug text primary key, name text not null, name_hi text not null, parent text, sort int not null) on commit drop;
  insert into _cat (slug, name, name_hi, parent, sort) values
    -- Food and snacks (existing group, sort 10)
    ('grocery-staples',       'Grocery and staples',           'किराना और राशन',              'food-and-snacks', 1),
    ('fruits-vegetables',     'Fruits and vegetables',         'फल और सब्ज़ियाँ',              'food-and-snacks', 2),
    ('dairy-eggs',            'Dairy and eggs',                'दूध, डेयरी और अंडे',            'food-and-snacks', 3),
    ('snacks-namkeen',        'Snacks and namkeen',            'स्नैक्स और नमकीन',             'food-and-snacks', 4),
    ('sweets-mithai',         'Sweets and mithai',             'मिठाई',                        'food-and-snacks', 5),
    ('beverages',             'Beverages',                     'पेय पदार्थ',                   'food-and-snacks', 6),
    ('bakery-cakes',          'Bakery and cakes',              'बेकरी और केक',                 'food-and-snacks', 7),
    ('dry-fruits-nuts',       'Dry fruits and nuts',           'सूखे मेवे',                    'food-and-snacks', 8),
    ('packaged-ready-to-eat', 'Packaged and ready-to-eat food','पैकेट बंद और तैयार खाना',       'food-and-snacks', 9),
    -- Fashion (new group, sort 20)
    ('fashion',               'Fashion',                       'फैशन',                         null, 20),
    ('mens-clothing',         'Men''s clothing',               'पुरुषों के कपड़े',               'fashion', 1),
    ('womens-clothing',       'Women''s clothing',             'महिलाओं के कपड़े',              'fashion', 2),
    ('kids-clothing',         'Kids'' clothing',               'बच्चों के कपड़े',                'fashion', 3),
    ('footwear',              'Footwear',                      'जूते-चप्पल',                   'fashion', 4),
    ('bags-accessories',      'Bags and accessories',          'बैग और एक्सेसरीज़',             'fashion', 5),
    ('jewellery',             'Artificial jewellery',          'आर्टिफ़िशियल ज्वेलरी',          'fashion', 6),
    ('rings',                 'Rings',                         'अंगूठियाँ',                    'jewellery', 1),
    ('necklaces-pendants',    'Necklaces and pendants',        'हार और पेंडेंट',               'jewellery', 2),
    ('earrings',              'Earrings',                      'बालियाँ और झुमके',              'jewellery', 3),
    ('bracelets-bangles',     'Bracelets and bangles',         'ब्रेसलेट और चूड़ियाँ',            'jewellery', 4),
    ('anklets',               'Anklets',                       'पायल',                         'jewellery', 5),
    ('jewellery-sets',        'Jewellery sets',                'ज्वेलरी सेट',                  'jewellery', 6),
    ('chains',                'Chains',                        'चेन',                          'jewellery', 7),
    ('other-jewellery',       'Other jewellery',               'दूसरे गहने',                   'jewellery', 8),
    -- Home (Home decor already exists at sort 30)
    ('kitchen-dining',        'Kitchen and dining',            'रसोई और डाइनिंग',               null, 40),
    ('furniture',             'Furniture',                     'फ़र्नीचर',                      null, 50),
    ('bedding-furnishing',    'Bedding and home furnishing',   'बेडिंग और होम फ़र्निशिंग',        null, 60),
    ('cleaning-household',    'Cleaning and household',        'सफ़ाई और घरेलू सामान',           null, 70),
    ('puja-festival',         'Puja and festival',             'पूजा और त्योहार',                null, 80),
    -- Handicrafts (existing group, sort 90)
    ('handloom-textiles',     'Handloom and textiles',         'हथकरघा और कपड़ा',               'handicrafts', 1),
    ('pottery-terracotta',    'Pottery and terracotta',        'मिट्टी के बर्तन और टेराकोटा',      'handicrafts', 2),
    ('art-paintings',         'Art and paintings',             'कला और पेंटिंग',                'handicrafts', 3),
    -- Everything else, one level
    ('beauty-personal-care',  'Beauty and personal care',      'ब्यूटी और पर्सनल केयर',          null, 100),
    ('health-wellness',       'Health and wellness',           'सेहत और वेलनेस',                null, 110),
    ('stationery-books',      'Stationery and books',          'स्टेशनरी और किताबें',            null, 120),
    ('toys-games',            'Toys and games',                'खिलौने और खेल',                 null, 130),
    ('gifts-hampers',         'Gifts and hampers',             'उपहार और हैम्पर',               null, 140),
    ('electronics-accessories','Electronics and accessories',  'इलेक्ट्रॉनिक्स और एक्सेसरीज़',    null, 150),
    ('pet-supplies',          'Pet supplies',                  'पालतू जानवरों का सामान',         null, 160),
    ('plants-gardening',      'Plants and gardening',          'पौधे और बागवानी',               null, 170);

  if exists (select 1 from _cat where char_length(name) not between 2 and 80 or char_length(name_hi) not between 2 and 80
                or slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$') then
    raise exception 'seed: a category name or slug is out of range' using errcode = 'P0001';
  end if;

  -- Three passes: a category can sit under a category that this same seed creates (Rings under Jewellery under Fashion). A row whose parent does not
  -- exist yet waits for the next pass; one that still has no parent after the last pass is an error. Rows already there do nothing.
  for v_pass in 1..3 loop
    for r in select * from _cat order by (parent is not null), sort, slug loop
      v_parent := null;
      v_path := r.slug;
      if r.parent is not null then
        select c.id, coalesce(c.path, c.slug) into v_parent, v_path from catalog.category c where c.slug = r.parent;
        if v_parent is null then
          if v_pass = 3 then raise exception 'seed: parent % not found', r.parent using errcode = 'P0001'; end if;
          continue;
        end if;
        v_path := v_path || '/' || r.slug;
      end if;
      insert into catalog.category (id, parent_id, slug, name, name_hi, path, wave, required_licences, restricted, sort_order, active)
      values (gen_random_uuid(), v_parent, r.slug, r.name, r.name_hi, v_path, 1, '{}', false, r.sort, true)
      on conflict (slug) do nothing;
      if found then n_cat := n_cat + 1; end if;
    end loop;
  end loop;

  -- Korza lists ARTIFICIAL jewellery only for now (owner decision 2026-12-26): real gold, silver and diamond jewellery needs BIS hallmark and HUID, gemstone
  -- certificates and a daily rate, none of which exists. An earlier run named this category "Jewellery and artificial jewellery"; rename it, but only
  -- while it still has that name (a name staff changed is never overwritten).
  update catalog.category set name = 'Artificial jewellery'
   where slug = 'jewellery' and name = 'Jewellery and artificial jewellery';
  update catalog.category set name_hi = 'आर्टिफ़िशियल ज्वेलरी'
   where slug = 'jewellery' and name_hi = 'गहने और आर्टिफ़िशियल ज्वेलरी';

  -- Existing categories: only an order position, and a Hindi name where none is set. Rider walk test goes last.
  update catalog.category c set sort_order = v.pos
    from (values ('food-and-snacks', 10), ('home-decor', 30), ('handicrafts', 90), ('rider-walk-test', 900)) v(slug, pos)
   where c.slug = v.slug and c.parent_id is null;
  update catalog.category c set name_hi = v.hi
    from (values ('food-and-snacks', 'खाना और स्नैक्स'), ('home-decor', 'घर की सजावट'), ('handicrafts', 'हस्तशिल्प')) v(slug, hi)
   where c.slug = v.slug and c.name_hi is null;

  -- ===== attributes =====
  -- slugs: the categories the field applies to (a field on a group also applies to its children). type text, number, bool, enum.
  -- The label is also what the CUSTOMER reads on the product page ("Net quantity: 500 g"), so it is short and has no examples.
  -- Values are checked by catalog.attribute_problems (text up to 200 characters, enum from the list). req = blocks "send for review".
  create temp table _attr (slugs text[] not null, code text not null, label text not null, type text not null, enum text[], req boolean not null)
    on commit drop;
  insert into _attr (slugs, code, label, type, enum, req) values
    -- ---- Food and snacks (the group, so every food child inherits these)
    (array['food-and-snacks'], 'diet',         'Veg or non-veg',                                     'enum', array['Vegetarian', 'Non-vegetarian', 'Contains egg'], true),
    (array['food-and-snacks'], 'net_quantity', 'Net quantity',        'text', null, true),
    (array['food-and-snacks'], 'shelf_life',   'Shelf life or best before',   'text', null, true),
    (array['food-and-snacks'], 'ingredients',  'Main ingredients',            'text', null, false),
    (array['food-and-snacks'], 'allergens',    'Allergens', 'text', null, false),
    (array['food-and-snacks'], 'storage',      'Storage instructions',                               'text', null, false),
    (array['food-and-snacks'], 'flavour', 'Flavour', 'text', null, false),
    (array['food-and-snacks'], 'item_form', 'Item form', 'enum', array['Powder', 'Flakes', 'Whole', 'Liquid', 'Paste', 'Granules', 'Solid', 'Other'], false),
    (array['food-and-snacks'], 'packaging_type', 'Packaging type', 'enum', array['Pouch', 'Box', 'Bottle', 'Jar', 'Can', 'Carton', 'Loose'], false),
    (array['food-and-snacks'], 'key_features', 'Key features', 'text', null, false),
    (array['food-and-snacks'], 'pack_contents', 'What is in the pack', 'text', null, false),
    (array['food-and-snacks'], 'top_nutrients', 'Top nutrients', 'text', null, false),
    (array['food-and-snacks'], 'energy_kcal', 'Energy per 100 g or 100 ml (kcal)', 'number', null, false),
    (array['food-and-snacks'], 'protein_g', 'Protein per 100 g or 100 ml (g)', 'number', null, false),
    (array['food-and-snacks'], 'carbs_g', 'Carbohydrate per 100 g or 100 ml (g)', 'number', null, false),
    (array['food-and-snacks'], 'sugar_g', 'Sugar per 100 g or 100 ml (g)', 'number', null, false),
    (array['food-and-snacks'], 'fat_g', 'Fat per 100 g or 100 ml (g)', 'number', null, false),
    (array['grocery-staples', 'dairy-eggs', 'snacks-namkeen', 'sweets-mithai', 'beverages', 'bakery-cakes', 'dry-fruits-nuts', 'packaged-ready-to-eat'], 'manufacturer_name', 'Manufacturer or marketer name', 'text', null, true),
    (array['grocery-staples', 'dairy-eggs', 'snacks-namkeen', 'sweets-mithai', 'beverages', 'bakery-cakes', 'dry-fruits-nuts', 'packaged-ready-to-eat'], 'manufacturer_address', 'Manufacturer or marketer address', 'text', null, true),
    (array['grocery-staples'], 'product_type', 'Product type', 'enum', array['Atta and flour', 'Rice', 'Dal and pulses', 'Cooking oil and ghee', 'Spices and masala', 'Salt and sugar', 'Other'], true),
    (array['fruits-vegetables'], 'product_type', 'Product type', 'enum', array['Fresh fruit', 'Fresh vegetable', 'Leafy greens', 'Cut or packed produce', 'Other'], true),
    (array['dairy-eggs'], 'product_type', 'Product type', 'enum', array['Milk', 'Curd and buttermilk', 'Paneer and cheese', 'Butter and ghee', 'Eggs', 'Other'], true),
    (array['snacks-namkeen'], 'product_type', 'Product type', 'enum', array['Chips and crisps', 'Namkeen and bhujia', 'Biscuits and cookies', 'Popcorn and puffed snacks', 'Other'], true),
    (array['sweets-mithai'], 'product_type', 'Product type', 'enum', array['Indian sweets', 'Chocolate and candy', 'Ready dessert', 'Other'], true),
    (array['beverages'], 'product_type', 'Product type', 'enum', array['Tea and coffee', 'Juice and drinks', 'Squash and syrup', 'Water and soda', 'Health drink', 'Other'], true),
    (array['bakery-cakes'], 'product_type', 'Product type', 'enum', array['Bread and buns', 'Cakes and pastries', 'Rusk and cookies', 'Other'], true),
    (array['dry-fruits-nuts'], 'product_type', 'Product type', 'enum', array['Nuts', 'Dried fruits', 'Seeds', 'Mixed pack', 'Other'], true),
    (array['packaged-ready-to-eat'], 'product_type', 'Product type', 'enum', array['Breakfast cereal', 'Instant noodles and pasta', 'Ready meals', 'Pickles and chutney', 'Sauces and spreads', 'Other'], true),
    (array['fruits-vegetables'], 'organic',      'Organically grown',                                'bool', null, false),
    -- ---- Fashion
    (array['mens-clothing'],   'garment_type', 'Type of clothing', 'enum',
       array['Shirt', 'T-shirt', 'Kurta', 'Trousers or jeans', 'Ethnic set', 'Jacket or sweater', 'Innerwear or nightwear', 'Other'], true),
    (array['womens-clothing'], 'garment_type', 'Type of clothing', 'enum',
       array['Saree', 'Kurta or kurti', 'Suit set', 'Lehenga', 'Dress', 'Top or tunic', 'Bottom wear', 'Dupatta or stole', 'Innerwear or nightwear', 'Other'], true),
    (array['kids-clothing'],   'garment_type', 'Type of clothing', 'enum',
       array['Top or T-shirt', 'Bottom wear', 'Dress or frock', 'Ethnic wear', 'Set', 'Innerwear or nightwear', 'Other'], true),
    (array['mens-clothing', 'womens-clothing', 'kids-clothing'], 'fabric', 'Fabric or material', 'text', null, true),
    (array['mens-clothing', 'womens-clothing', 'kids-clothing'], 'fit', 'Fit', 'enum', array['Regular', 'Slim', 'Loose', 'Free size'], false),
    (array['mens-clothing', 'womens-clothing', 'kids-clothing'], 'occasion', 'Occasion', 'enum',
       array['Daily wear', 'Casual', 'Festive', 'Formal', 'Wedding', 'Sports'], false),
    (array['mens-clothing', 'womens-clothing', 'kids-clothing'], 'care', 'Wash and care instructions', 'text', null, false),
    (array['kids-clothing'],   'age_range', 'Age range', 'text', null, false),
    (array['mens-clothing'], 'gender', 'For', 'enum', array['Men', 'Unisex'], true),
    (array['womens-clothing'], 'gender', 'For', 'enum', array['Women', 'Unisex'], true),
    (array['kids-clothing'], 'gender', 'For', 'enum', array['Boys', 'Girls', 'Unisex'], true),
    (array['footwear'], 'footwear_type', 'Type of footwear', 'enum',
       array['Sandals', 'Casual shoes', 'Sports shoes', 'Formal shoes', 'Slippers', 'Ethnic footwear', 'Other'], true),
    (array['footwear'], 'gender', 'For', 'enum', array['Men', 'Women', 'Kids', 'Unisex'], true),
    (array['footwear'], 'material', 'Material', 'enum', array['Wood', 'Metal', 'Brass', 'Copper', 'Stainless steel', 'Iron', 'Glass', 'Ceramic', 'Clay or terracotta', 'Stone or marble', 'Plastic', 'Leather', 'Rubber', 'Canvas', 'Synthetic', 'Cotton', 'Silk', 'Jute', 'Paper or cardboard', 'Cane or bamboo', 'Other'], false),
    (array['bags-accessories'], 'accessory_type', 'Type', 'enum',
       array['Handbag', 'Backpack', 'Wallet or purse', 'Belt', 'Scarf or stole', 'Cap or hat', 'Sunglasses', 'Other'], true),
    (array['bags-accessories'], 'material', 'Material', 'enum', array['Wood', 'Metal', 'Brass', 'Copper', 'Stainless steel', 'Iron', 'Glass', 'Ceramic', 'Clay or terracotta', 'Stone or marble', 'Plastic', 'Leather', 'Rubber', 'Canvas', 'Synthetic', 'Cotton', 'Silk', 'Jute', 'Paper or cardboard', 'Cane or bamboo', 'Other'], false),
    (array['jewellery'], 'material', 'Material', 'enum',
       array['Alloy', 'Brass', 'Copper', 'Stainless steel', 'Beads or thread', 'Artificial or imitation', 'Other'], true),
    (array['jewellery'], 'net_weight_g', 'Jewellery weight in grams', 'number', null, false),
    (array['jewellery'], 'gender', 'For', 'enum', array['Women', 'Men', 'Kids', 'Unisex'], true),
    (array['jewellery'], 'plating', 'Plating', 'enum', array['Gold plated', 'Silver plated', 'Rose gold plated', 'Rhodium plated', 'Oxidised', 'None'], false),
    (array['jewellery'], 'stone_type', 'Stone type', 'enum', array['CZ or American diamond', 'Kundan', 'Polki', 'Pearl', 'Meenakari', 'Crystal', 'None'], false),
    (array['jewellery'], 'adjustable', 'Adjustable', 'bool', null, false),
    (array['jewellery'], 'anti_tarnish', 'Anti-tarnish or waterproof', 'bool', null, false),
    (array['jewellery'], 'occasion', 'Occasion', 'enum', array['Daily wear', 'Party', 'Wedding', 'Festive', 'All occasions'], false),
    (array['jewellery'], 'style', 'Style', 'enum', array['Traditional', 'Modern', 'Temple', 'Minimal'], false),
    (array['jewellery'], 'care', 'Care instructions', 'text', null, false),
    (array['jewellery'], 'manufacturer_name', 'Manufacturer or marketer name', 'text', null, false),
    (array['jewellery'], 'manufacturer_address', 'Manufacturer or marketer address', 'text', null, false),
    (array['mens-clothing', 'womens-clothing', 'kids-clothing', 'footwear', 'bags-accessories', 'jewellery', 'home-decor', 'kitchen-dining', 'furniture', 'bedding-furnishing', 'cleaning-household', 'puja-festival', 'handicrafts', 'beauty-personal-care', 'health-wellness', 'stationery-books', 'toys-games', 'gifts-hampers', 'electronics-accessories', 'pet-supplies', 'plants-gardening'], 'key_features', 'Key features', 'text', null, false),
    (array['mens-clothing', 'womens-clothing', 'kids-clothing', 'footwear', 'bags-accessories', 'home-decor', 'kitchen-dining', 'furniture', 'bedding-furnishing', 'cleaning-household', 'puja-festival', 'handicrafts', 'beauty-personal-care', 'health-wellness', 'stationery-books', 'toys-games', 'pet-supplies', 'plants-gardening'], 'pack_contents', 'What is in the pack', 'text', null, false),
    (array['jewellery'], 'pack_contents', 'What is in the pack', 'text', null, true),
    (array['mens-clothing', 'womens-clothing', 'kids-clothing', 'footwear', 'bags-accessories', 'jewellery', 'home-decor', 'furniture', 'cleaning-household', 'puja-festival', 'handicrafts', 'beauty-personal-care', 'health-wellness', 'stationery-books', 'toys-games', 'gifts-hampers', 'electronics-accessories', 'pet-supplies', 'plants-gardening'], 'pieces_in_pack', 'Number of pieces in the pack', 'number', null, false),
    -- ---- Home
    (array['home-decor'], 'material',   'Material', 'enum', array['Wood', 'Metal', 'Brass', 'Copper', 'Stainless steel', 'Iron', 'Glass', 'Ceramic', 'Clay or terracotta', 'Stone or marble', 'Plastic', 'Leather', 'Rubber', 'Canvas', 'Synthetic', 'Cotton', 'Silk', 'Jute', 'Paper or cardboard', 'Cane or bamboo', 'Other'], false),
    (array['home-decor'], 'dimensions', 'Size', 'text', null, false),
    (array['kitchen-dining'], 'material', 'Material', 'enum', array['Wood', 'Metal', 'Brass', 'Copper', 'Stainless steel', 'Iron', 'Glass', 'Ceramic', 'Clay or terracotta', 'Stone or marble', 'Plastic', 'Leather', 'Rubber', 'Canvas', 'Synthetic', 'Cotton', 'Silk', 'Jute', 'Paper or cardboard', 'Cane or bamboo', 'Other'], false),
    (array['kitchen-dining'], 'capacity', 'Capacity or size', 'text', null, false),
    (array['kitchen-dining'], 'pieces_in_pack', 'Number of pieces in the pack', 'number', null, false),
    (array['kitchen-dining'], 'food_safe', 'Safe for food use', 'bool', null, false),
    (array['furniture'], 'material',   'Material', 'enum', array['Wood', 'Metal', 'Brass', 'Copper', 'Stainless steel', 'Iron', 'Glass', 'Ceramic', 'Clay or terracotta', 'Stone or marble', 'Plastic', 'Leather', 'Rubber', 'Canvas', 'Synthetic', 'Cotton', 'Silk', 'Jute', 'Paper or cardboard', 'Cane or bamboo', 'Other'], false),
    (array['furniture'], 'dimensions', 'Size: length x width x height', 'text', null, true),
    (array['furniture'], 'assembly',   'Assembly', 'enum', array['Ready to use', 'Self-assembly needed', 'Installation by seller'], false),
    (array['furniture'], 'warranty',   'Warranty', 'text', null, false),
    (array['bedding-furnishing'], 'material', 'Material', 'enum', array['Wood', 'Metal', 'Brass', 'Copper', 'Stainless steel', 'Iron', 'Glass', 'Ceramic', 'Clay or terracotta', 'Stone or marble', 'Plastic', 'Leather', 'Rubber', 'Canvas', 'Synthetic', 'Cotton', 'Silk', 'Jute', 'Paper or cardboard', 'Cane or bamboo', 'Other'], false),
    (array['bedding-furnishing'], 'bed_size', 'Bed size', 'enum', array['Single', 'Double', 'Queen', 'King', 'Free size', 'Other'], false),
    (array['bedding-furnishing'], 'pieces_in_set', 'Number of pieces in the set', 'number', null, false),
    (array['bedding-furnishing'], 'care', 'Wash and care instructions', 'text', null, false),
    (array['cleaning-household'], 'net_quantity', 'Net quantity', 'text', null, true),
    (array['cleaning-household'], 'packed_by',    'Manufacturer or packer name and address', 'text', null, true),
    (array['puja-festival'], 'item_type', 'Type', 'enum',
       array['Idol or murti', 'Diya or lamp', 'Incense or agarbatti', 'Puja thali or accessories', 'Festival decoration', 'Rangoli', 'Other'], false),
    (array['puja-festival'], 'material', 'Material', 'enum', array['Wood', 'Metal', 'Brass', 'Copper', 'Stainless steel', 'Iron', 'Glass', 'Ceramic', 'Clay or terracotta', 'Stone or marble', 'Plastic', 'Leather', 'Rubber', 'Canvas', 'Synthetic', 'Cotton', 'Silk', 'Jute', 'Paper or cardboard', 'Cane or bamboo', 'Other'], false),
    -- ---- Handicrafts (the group) and its children
    (array['handicrafts'], 'material',  'Material', 'enum', array['Wood', 'Metal', 'Brass', 'Copper', 'Stainless steel', 'Iron', 'Glass', 'Ceramic', 'Clay or terracotta', 'Stone or marble', 'Plastic', 'Leather', 'Rubber', 'Canvas', 'Synthetic', 'Cotton', 'Silk', 'Jute', 'Paper or cardboard', 'Cane or bamboo', 'Other'], false),
    (array['handicrafts'], 'technique', 'How it is made', 'text', null, false),
    (array['handloom-textiles'], 'fabric', 'Fabric', 'text', null, true),
    (array['handloom-textiles'], 'weave',  'Weave or craft', 'text', null, false),
    (array['pottery-terracotta'], 'food_safe', 'Safe for food use', 'bool', null, false),
    (array['art-paintings'], 'medium', 'Medium', 'enum', array['Oil', 'Acrylic', 'Watercolour', 'Ink or pencil', 'Print', 'Mixed media', 'Other'], true),
    (array['art-paintings'], 'artist_name', 'Artist name', 'text', null, false),
    (array['art-paintings'], 'framed', 'Comes framed', 'bool', null, false),
    (array['art-paintings'], 'art_size', 'Size', 'text', null, false),
    -- ---- Beauty, health, stationery, toys, gifts, electronics, pets, plants
    (array['beauty-personal-care'], 'net_quantity', 'Net quantity', 'text', null, true),
    (array['beauty-personal-care'], 'shelf_life',   'Expiry date or shelf life', 'text', null, true),
    (array['beauty-personal-care'], 'ingredients',  'Main ingredients', 'text', null, true),
    (array['beauty-personal-care'], 'packed_by',    'Manufacturer or packer name and address', 'text', null, true),
    (array['beauty-personal-care'], 'skin_hair_type', 'Suitable for', 'enum', array['All types', 'Dry', 'Oily', 'Sensitive', 'Combination', 'Not applicable'], false),
    (array['health-wellness'], 'net_quantity', 'Net quantity', 'text', null, true),
    (array['health-wellness'], 'shelf_life',   'Expiry date or shelf life', 'text', null, true),
    (array['health-wellness'], 'ingredients',  'Main ingredients', 'text', null, true),
    (array['health-wellness'], 'packed_by',    'Manufacturer or packer name and address', 'text', null, true),
    (array['health-wellness'], 'certification', 'Licence or certification number', 'text', null, false),
    (array['stationery-books'], 'item_type', 'Type', 'enum', array['Book', 'Notebook or diary', 'Pen or writing', 'Art supplies', 'Office supplies', 'Other'], true),
    (array['stationery-books'], 'author',   'Author (for books)', 'text', null, false),
    (array['stationery-books'], 'language', 'Language (for books)', 'text', null, false),
    (array['stationery-books'], 'isbn',     'ISBN (for books)', 'text', null, false),
    (array['toys-games'], 'age_group', 'Suitable age', 'enum',
       array['0 to 2 years', '3 to 5 years', '6 to 8 years', '9 to 12 years', '13 years and above', 'All ages'], true),
    (array['toys-games'], 'material', 'Material', 'enum', array['Wood', 'Metal', 'Brass', 'Copper', 'Stainless steel', 'Iron', 'Glass', 'Ceramic', 'Clay or terracotta', 'Stone or marble', 'Plastic', 'Leather', 'Rubber', 'Canvas', 'Synthetic', 'Cotton', 'Silk', 'Jute', 'Paper or cardboard', 'Cane or bamboo', 'Other'], false),
    (array['toys-games'], 'certification', 'Safety certification', 'text', null, false),
    (array['gifts-hampers'], 'box_contents', 'What is in the box', 'text', null, true),
    (array['gifts-hampers'], 'occasion', 'Occasion', 'enum', array['Birthday', 'Wedding', 'Festival', 'Anniversary', 'Corporate', 'Any occasion'], false),
    (array['electronics-accessories'], 'warranty', 'Warranty', 'text', null, true),
    (array['electronics-accessories'], 'box_contents', 'What is in the box', 'text', null, true),
    (array['electronics-accessories'], 'model_number', 'Model number', 'text', null, false),
    (array['electronics-accessories'], 'certification', 'BIS or other certification number', 'text', null, false),
    (array['pet-supplies'], 'pet_type', 'For which pet', 'enum', array['Dog', 'Cat', 'Bird', 'Fish', 'Small animals', 'Other'], true),
    (array['pet-supplies'], 'net_quantity', 'Net quantity', 'text', null, false),
    (array['pet-supplies'], 'shelf_life', 'Expiry date or shelf life (for food)', 'text', null, false),
    (array['plants-gardening'], 'item_type', 'Type', 'enum', array['Plant', 'Seeds', 'Pot or planter', 'Soil or fertiliser', 'Garden tools', 'Other'], true),
    (array['plants-gardening'], 'plant_size', 'Plant or pot size', 'text', null, false),
    (array['plants-gardening'], 'light_need', 'Light needed', 'enum', array['Full sun', 'Partial sun', 'Shade', 'Not applicable'], false),
    (array['plants-gardening'], 'care_note', 'Care instructions', 'text', null, false);

  -- The same limits api.admin_attribute_save enforces (0128), so a bad row fails here and not in a seller's form.
  if exists (
    select 1 from _attr a
     where a.code !~ '^[a-z][a-z0-9_]{1,39}$' or a.code = 'title_hi'
        or char_length(a.label) not between 1 and 60
        or a.type not in ('text', 'number', 'enum', 'bool')
        or (a.type = 'enum') <> (a.enum is not null)
        or (a.type = 'enum' and (cardinality(a.enum) not between 1 and 50
              or (select count(distinct x) from unnest(a.enum) x) <> cardinality(a.enum)
              or exists (select 1 from unnest(a.enum) x where x = '' or char_length(x) > 60)))
  ) then
    raise exception 'seed: an attribute definition breaks the limits' using errcode = 'P0001';
  end if;

  for r in select a.code, a.label, a.type, a.enum, a.req, s as slug from _attr a, unnest(a.slugs) s loop
    select c.id into v_id from catalog.category c where c.slug = r.slug;
    if v_id is null then raise exception 'seed: attribute % names the unknown category %', r.code, r.slug using errcode = 'P0001'; end if;
    insert into catalog.attribute (id, category_id, code, label, type, enum_values, required, filterable)
    values (gen_random_uuid(), v_id, r.code, r.label, r.type, r.enum, r.req, false)
    on conflict (category_id, code) do nothing;
    if found then n_attr := n_attr + 1; end if;
  end loop;

  -- FSSAI is the SHOP's (migration 0279): it is entered once in the seller app, not per product. The old per-product field and the old single
  -- "packer" field of the food group are removed (no product has a value yet); the 8 packaged food categories now REQUIRE the licence 'fssai'.
  delete from catalog.attribute a using catalog.category c
   where a.category_id = c.id and a.code = 'fssai_number'
     and c.slug in ('grocery-staples', 'fruits-vegetables', 'dairy-eggs', 'snacks-namkeen', 'sweets-mithai', 'beverages', 'bakery-cakes', 'dry-fruits-nuts', 'packaged-ready-to-eat');
  delete from catalog.attribute a using catalog.category c
   where a.category_id = c.id and a.code = 'packed_by' and c.slug = 'food-and-snacks';
  -- Purity or hallmark is for real gold and silver, which Korza does not list: removed from the jewellery fields.
  delete from catalog.attribute a using catalog.category c
   where a.category_id = c.id and a.code = 'purity' and c.slug = 'jewellery';
  update catalog.category set required_licences = array['fssai']
   where slug in ('grocery-staples', 'dairy-eggs', 'snacks-namkeen', 'sweets-mithai', 'beverages', 'bakery-cakes', 'dry-fruits-nuts', 'packaged-ready-to-eat')
     and not ('fssai' = any (required_licences));

  -- Jewellery material is the artificial-jewellery list (alloy, brass, copper, stainless steel, beads or thread; no gold or silver). An attribute created by an earlier run keeps its old
  -- choice list, so it is updated here; the trigger of migration 0278 clears its Hindi list and the fill below builds it again.
  update catalog.attribute a
     set enum_values = array['Alloy', 'Brass', 'Copper', 'Stainless steel', 'Beads or thread', 'Artificial or imitation', 'Other']
    from catalog.category c
   where a.category_id = c.id and c.slug = 'jewellery' and a.code = 'material'
     and a.enum_values is distinct from array['Alloy', 'Brass', 'Copper', 'Stainless steel', 'Beads or thread', 'Artificial or imitation', 'Other'];

  -- Material is a DROPDOWN everywhere (search filters by it, and free text would split into "Brass", "brass" and "Pure brass"). An earlier run made it a text
  -- box on these categories; convert it while no product holds a value (the Hindi list is rebuilt below). A category where staff already changed the type is left alone.
  update catalog.attribute a
     set type = 'enum', enum_values = array['Wood', 'Metal', 'Brass', 'Copper', 'Stainless steel', 'Iron', 'Glass', 'Ceramic', 'Clay or terracotta', 'Stone or marble', 'Plastic', 'Leather', 'Rubber', 'Canvas', 'Synthetic', 'Cotton', 'Silk', 'Jute', 'Paper or cardboard', 'Cane or bamboo', 'Other']
    from catalog.category c
   where a.category_id = c.id and a.code = 'material' and a.type = 'text'
     and c.slug in ('footwear', 'bags-accessories', 'home-decor', 'kitchen-dining', 'furniture', 'bedding-furnishing', 'puja-festival', 'handicrafts', 'toys-games')
     and not exists (select 1 from catalog.product p where p.category_id = c.id and p.attributes ? 'material');

  -- Hindi labels (migration 0277). Matched by the English label, only where none is set, so a label staff changed is never overwritten.
  -- A draft for a native read: docs/hindi-review/hindi-strings-categories.csv. Enum VALUES stay English.
  update catalog.attribute a set label_hi = v.hi
    from (values
      ('Type', 'प्रकार'),
      ('Suitable age', 'उम्र के अनुसार'),
      ('Age range', 'उम्र का दायरा'),
      ('Allergens', 'एलर्जी करने वाली चीज़ें'),
      ('Size', 'आकार'),
      ('Artist name', 'कलाकार का नाम'),
      ('Assembly', 'असेंबली'),
      ('Author (for books)', 'लेखक (किताबों के लिए)'),
      ('Bed size', 'बिस्तर का आकार'),
      ('What is in the box', 'डिब्बे में क्या है'),
      ('Capacity or size', 'क्षमता या आकार'),
      ('Wash and care instructions', 'धोने और देखभाल की जानकारी'),
      ('Care instructions', 'देखभाल की जानकारी'),
      ('BIS or other certification number', 'BIS या दूसरा प्रमाणपत्र नंबर'),
      ('Licence or certification number', 'लाइसेंस या प्रमाणपत्र नंबर'),
      ('Safety certification', 'सुरक्षा प्रमाणपत्र'),
      ('Veg or non-veg', 'शाकाहारी या मांसाहारी'),
      ('Size: length x width x height', 'आकार: लंबाई x चौड़ाई x ऊँचाई'),
      ('Fabric', 'कपड़ा'),
      ('Fabric or material', 'कपड़ा या सामग्री'),
      ('Fit', 'फ़िट'),
      ('Safe for food use', 'खाने के लिए सुरक्षित'),
      ('Type of footwear', 'जूते-चप्पल का प्रकार'),
      ('Comes framed', 'फ़्रेम के साथ'),
      ('FSSAI licence or registration number', 'FSSAI लाइसेंस या पंजीकरण नंबर'),
      ('Type of clothing', 'कपड़े का प्रकार'),
      ('For', 'किसके लिए'),
      ('Main ingredients', 'मुख्य सामग्री'),
      ('ISBN (for books)', 'ISBN (किताबों के लिए)'),
      ('Language (for books)', 'भाषा (किताबों के लिए)'),
      ('Light needed', 'ज़रूरी रोशनी'),
      ('Material', 'सामग्री'),
      ('Medium', 'माध्यम'),
      ('Model number', 'मॉडल नंबर'),
      ('Net quantity', 'कुल मात्रा'),
      ('Jewellery weight in grams', 'गहने का वज़न (ग्राम)'),
      ('Occasion', 'मौका'),
      ('Organically grown', 'जैविक तरीके से उगाया'),
      ('Manufacturer or packer name and address', 'निर्माता या पैक करने वाले का नाम और पता'),
      ('For which pet', 'किस पालतू के लिए'),
      ('Number of pieces in the pack', 'पैक में पीस की संख्या'),
      ('Number of pieces in the set', 'सेट में पीस की संख्या'),
      ('Plant or pot size', 'पौधे या गमले का आकार'),
      ('Purity or hallmark', 'शुद्धता या हॉलमार्क'),
      ('Expiry date or shelf life', 'एक्सपायरी की तारीख या शेल्फ़ लाइफ़'),
      ('Expiry date or shelf life (for food)', 'एक्सपायरी की तारीख या शेल्फ़ लाइफ़ (खाने के लिए)'),
      ('Shelf life or best before', 'शेल्फ़ लाइफ़ या इस तारीख से पहले इस्तेमाल करें'),
      ('Suitable for', 'किसके लिए सही'),
      ('Storage instructions', 'रखने का तरीका'),
      ('How it is made', 'कैसे बना है'),
      ('Warranty', 'वारंटी'),
      ('Weave or craft', 'बुनाई या शिल्प')
    ,
      ('Product type', 'उत्पाद का प्रकार'),
      ('Flavour', 'स्वाद'),
      ('Item form', 'रूप'),
      ('Packaging type', 'पैकेजिंग का प्रकार'),
      ('Key features', 'मुख्य खूबियाँ'),
      ('What is in the pack', 'पैक में क्या है'),
      ('Top nutrients', 'मुख्य पोषक तत्व'),
      ('Energy per 100 g or 100 ml (kcal)', 'ऊर्जा, प्रति 100 ग्राम या 100 मिली (kcal)'),
      ('Protein per 100 g or 100 ml (g)', 'प्रोटीन, प्रति 100 ग्राम या 100 मिली (ग्राम)'),
      ('Carbohydrate per 100 g or 100 ml (g)', 'कार्बोहाइड्रेट, प्रति 100 ग्राम या 100 मिली (ग्राम)'),
      ('Sugar per 100 g or 100 ml (g)', 'चीनी, प्रति 100 ग्राम या 100 मिली (ग्राम)'),
      ('Fat per 100 g or 100 ml (g)', 'वसा, प्रति 100 ग्राम या 100 मिली (ग्राम)'),
      ('Manufacturer or marketer name', 'निर्माता या मार्केटर का नाम'),
      ('Manufacturer or marketer address', 'निर्माता या मार्केटर का पता')
    ,
      ('Plating', 'परत (प्लेटिंग)'),
      ('Stone type', 'पत्थर का प्रकार'),
      ('Adjustable', 'एडजस्टेबल (नाप बदल सकते हैं)'),
      ('Anti-tarnish or waterproof', 'काला न पड़ने वाला या वॉटरप्रूफ'),
      ('Style', 'स्टाइल')
    ) v(label, hi)
   where a.label = v.label and a.label_hi is null;

  -- Hindi words for the choices of dropdown attributes (migration 0278): the Hindi list is built in the order of enum_values, and only for an attribute
  -- that has none yet and whose every choice has a word below. The STORED choice stays English. A draft for a native read.
  create temp table _enum_hi (en text primary key, hi text not null) on commit drop;
  insert into _enum_hi (en, hi) values
    ('0 to 2 years', '0 से 2 साल'),
    ('13 years and above', '13 साल और उससे ज़्यादा'),
    ('3 to 5 years', '3 से 5 साल'),
    ('6 to 8 years', '6 से 8 साल'),
    ('9 to 12 years', '9 से 12 साल'),
    ('Acrylic', 'एक्रेलिक'),
    ('All ages', 'सभी उम्र'),
    ('All types', 'सभी तरह की'),
    ('Anniversary', 'सालगिरह'),
    ('Any occasion', 'कोई भी मौका'),
    ('Art supplies', 'कला का सामान'),
    ('Artificial or imitation', 'आर्टिफ़िशियल (इमिटेशन)'),
    ('Backpack', 'बैकपैक'),
    ('Beads or thread', 'मोती या धागा'),
    ('Belt', 'बेल्ट'),
    ('Bird', 'पक्षी'),
    ('Birthday', 'जन्मदिन'),
    ('Book', 'किताब'),
    ('Bottom wear', 'नीचे पहनने के कपड़े'),
    ('Brass', 'पीतल'),
    ('Cap or hat', 'टोपी'),
    ('Casual', 'कैज़ुअल'),
    ('Casual shoes', 'कैज़ुअल जूते'),
    ('Cat', 'बिल्ली'),
    ('Combination', 'मिली-जुली'),
    ('Contains egg', 'अंडा शामिल'),
    ('Copper', 'तांबा'),
    ('Corporate', 'कॉर्पोरेट'),
    ('Daily wear', 'रोज़ पहनने के लिए'),
    ('Diya or lamp', 'दीया या दीपक'),
    ('Dog', 'कुत्ता'),
    ('Double', 'डबल'),
    ('Dress', 'ड्रेस'),
    ('Dress or frock', 'ड्रेस या फ़्रॉक'),
    ('Dry', 'रूखी'),
    ('Dupatta or stole', 'दुपट्टा या स्टोल'),
    ('Ethnic footwear', 'पारंपरिक जूते-चप्पल'),
    ('Ethnic set', 'पारंपरिक सेट'),
    ('Ethnic wear', 'पारंपरिक कपड़े'),
    ('Festival', 'त्योहार'),
    ('Festival decoration', 'त्योहार की सजावट'),
    ('Festive', 'त्योहार के लिए'),
    ('Fish', 'मछली'),
    ('Formal', 'फ़ॉर्मल'),
    ('Formal shoes', 'फ़ॉर्मल जूते'),
    ('Free size', 'फ़्री साइज़'),
    ('Full sun', 'पूरी धूप'),
    ('Garden tools', 'बागवानी के औज़ार'),
    ('Gold', 'सोना'),
    ('Handbag', 'हैंडबैग'),
    ('Idol or murti', 'मूर्ति'),
    ('Incense or agarbatti', 'अगरबत्ती या धूप'),
    ('Ink or pencil', 'स्याही या पेंसिल'),
    ('Innerwear or nightwear', 'अंदर के या सोने के कपड़े'),
    ('Installation by seller', 'विक्रेता लगाकर देगा'),
    ('Jacket or sweater', 'जैकेट या स्वेटर'),
    ('Kids', 'बच्चे'),
    ('King', 'किंग'),
    ('Kurta', 'कुर्ता'),
    ('Kurta or kurti', 'कुर्ता या कुर्ती'),
    ('Lehenga', 'लहंगा'),
    ('Loose', 'ढीला'),
    ('Men', 'पुरुष'),
    ('Mixed media', 'मिक्स्ड मीडिया'),
    ('Non-vegetarian', 'मांसाहारी'),
    ('Not applicable', 'लागू नहीं'),
    ('Notebook or diary', 'नोटबुक या डायरी'),
    ('Office supplies', 'दफ़्तर का सामान'),
    ('Oil', 'ऑयल पेंट'),
    ('Oily', 'तैलीय'),
    ('Other', 'दूसरा'),
    ('Partial sun', 'आधी धूप'),
    ('Pen or writing', 'पेन या लिखने का सामान'),
    ('Plant', 'पौधा'),
    ('Pot or planter', 'गमला'),
    ('Print', 'प्रिंट'),
    ('Puja thali or accessories', 'पूजा की थाली या सामान'),
    ('Queen', 'क्वीन'),
    ('Rangoli', 'रंगोली'),
    ('Ready to use', 'इस्तेमाल के लिए तैयार'),
    ('Regular', 'रेगुलर'),
    ('Sandals', 'सैंडल'),
    ('Saree', 'साड़ी'),
    ('Scarf or stole', 'स्कार्फ़ या स्टोल'),
    ('Seeds', 'बीज'),
    ('Self-assembly needed', 'खुद जोड़ना होगा'),
    ('Sensitive', 'संवेदनशील'),
    ('Set', 'सेट'),
    ('Shade', 'छाया'),
    ('Shirt', 'शर्ट'),
    ('Silver', 'चांदी'),
    ('Single', 'सिंगल'),
    ('Slim', 'स्लिम'),
    ('Slippers', 'चप्पल'),
    ('Small animals', 'छोटे जानवर'),
    ('Soil or fertiliser', 'मिट्टी या खाद'),
    ('Sports', 'खेल'),
    ('Sports shoes', 'स्पोर्ट्स शूज़'),
    ('Suit set', 'सूट सेट'),
    ('Sunglasses', 'धूप का चश्मा'),
    ('T-shirt', 'टी-शर्ट'),
    ('Top or T-shirt', 'टॉप या टी-शर्ट'),
    ('Top or tunic', 'टॉप या ट्यूनिक'),
    ('Trousers or jeans', 'पैंट या जींस'),
    ('Unisex', 'सभी के लिए'),
    ('Vegetarian', 'शाकाहारी'),
    ('Wallet or purse', 'बटुआ या पर्स'),
    ('Watercolour', 'वॉटरकलर'),
    ('Wedding', 'शादी'),
    ('Women', 'महिला'),
    ('Powder', 'पाउडर'),
    ('Flakes', 'फ़्लेक्स'),
    ('Whole', 'साबुत'),
    ('Liquid', 'तरल'),
    ('Paste', 'पेस्ट'),
    ('Granules', 'दाने'),
    ('Solid', 'ठोस'),
    ('Pouch', 'पाउच'),
    ('Box', 'डिब्बा'),
    ('Bottle', 'बोतल'),
    ('Jar', 'जार'),
    ('Can', 'कैन'),
    ('Carton', 'कार्टन'),
    ('Atta and flour', 'आटा और मैदा'),
    ('Rice', 'चावल'),
    ('Dal and pulses', 'दाल और दलहन'),
    ('Cooking oil and ghee', 'खाने का तेल और घी'),
    ('Spices and masala', 'मसाले'),
    ('Salt and sugar', 'नमक और चीनी'),
    ('Fresh fruit', 'ताज़े फल'),
    ('Fresh vegetable', 'ताज़ी सब्ज़ी'),
    ('Leafy greens', 'पत्तेदार सब्ज़ियाँ'),
    ('Cut or packed produce', 'कटे या पैक किए फल-सब्ज़ी'),
    ('Milk', 'दूध'),
    ('Curd and buttermilk', 'दही और छाछ'),
    ('Paneer and cheese', 'पनीर और चीज़'),
    ('Butter and ghee', 'मक्खन और घी'),
    ('Eggs', 'अंडे'),
    ('Chips and crisps', 'चिप्स'),
    ('Namkeen and bhujia', 'नमकीन और भुजिया'),
    ('Biscuits and cookies', 'बिस्कुट और कुकीज़'),
    ('Popcorn and puffed snacks', 'पॉपकॉर्न और कुरकुरे स्नैक्स'),
    ('Indian sweets', 'भारतीय मिठाई'),
    ('Chocolate and candy', 'चॉकलेट और टॉफ़ी'),
    ('Ready dessert', 'तैयार मिठाई-डेज़र्ट'),
    ('Tea and coffee', 'चाय और कॉफ़ी'),
    ('Juice and drinks', 'जूस और ठंडे पेय'),
    ('Squash and syrup', 'शरबत और सिरप'),
    ('Water and soda', 'पानी और सोडा'),
    ('Health drink', 'हेल्थ ड्रिंक'),
    ('Bread and buns', 'ब्रेड और बन'),
    ('Cakes and pastries', 'केक और पेस्ट्री'),
    ('Rusk and cookies', 'रस्क और कुकीज़'),
    ('Nuts', 'मेवे'),
    ('Dried fruits', 'सूखे फल'),
    ('Mixed pack', 'मिक्स पैक'),
    ('Breakfast cereal', 'नाश्ते के अनाज (सीरियल)'),
    ('Instant noodles and pasta', 'इंस्टेंट नूडल्स और पास्ता'),
    ('Ready meals', 'तैयार खाना'),
    ('Pickles and chutney', 'अचार और चटनी'),
    ('Sauces and spreads', 'सॉस और स्प्रेड'),
    ('Alloy', 'मिश्र धातु'),
    ('Stainless steel', 'स्टेनलेस स्टील'),
    ('Gold plated', 'गोल्ड प्लेटेड'),
    ('Silver plated', 'सिल्वर प्लेटेड'),
    ('Rose gold plated', 'रोज़ गोल्ड प्लेटेड'),
    ('Rhodium plated', 'रोडियम प्लेटेड'),
    ('Oxidised', 'ऑक्सीडाइज़्ड'),
    ('None', 'कोई नहीं'),
    ('CZ or American diamond', 'सीज़ेड या अमेरिकन डायमंड'),
    ('Kundan', 'कुंदन'),
    ('Polki', 'पोल्की'),
    ('Pearl', 'मोती'),
    ('Meenakari', 'मीनाकारी'),
    ('Crystal', 'क्रिस्टल'),
    ('Party', 'पार्टी'),
    ('All occasions', 'हर मौके के लिए'),
    ('Traditional', 'पारंपरिक'),
    ('Modern', 'आधुनिक'),
    ('Temple', 'टेंपल'),
    ('Minimal', 'मिनिमल'),
    ('Wood', 'लकड़ी'),
    ('Metal', 'धातु'),
    ('Iron', 'लोहा'),
    ('Glass', 'काँच'),
    ('Ceramic', 'सिरेमिक'),
    ('Clay or terracotta', 'मिट्टी या टेराकोटा'),
    ('Stone or marble', 'पत्थर या संगमरमर'),
    ('Plastic', 'प्लास्टिक'),
    ('Leather', 'चमड़ा'),
    ('Rubber', 'रबर'),
    ('Canvas', 'कैनवस'),
    ('Synthetic', 'सिंथेटिक'),
    ('Cotton', 'सूती'),
    ('Silk', 'रेशम'),
    ('Jute', 'जूट'),
    ('Paper or cardboard', 'काग़ज़ या गत्ता'),
    ('Cane or bamboo', 'बेंत या बाँस'),
    ('Boys', 'लड़के'),
    ('Girls', 'लड़कियाँ');
  update catalog.attribute a
     set enum_values_hi = (select array_agg(h.hi order by t.o) from unnest(a.enum_values) with ordinality t(v, o) join _enum_hi h on h.en = t.v)
   where a.type = 'enum' and a.enum_values_hi is null
     and not exists (select 1 from unnest(a.enum_values) v where v not in (select en from _enum_hi));

  -- A code must not repeat along one category chain (a child field with the code of its group's field would show twice).
  if exists (
    select 1 from catalog.category c
     where c.slug in (select slug from _cat union select x from unnest(array['food-and-snacks', 'home-decor', 'handicrafts']) x)
       and (select count(*) - count(distinct a.code) from catalog.applicable_attributes(c.id) a) > 0
  ) then
    raise exception 'seed: an attribute code repeats along a category chain' using errcode = 'P0001';
  end if;

  raise notice 'dev_catalog_categories: % categories and % attributes added (existing ones are left as they are)', n_cat, n_attr;
end
$seed$;
