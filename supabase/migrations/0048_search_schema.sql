-- 0048_search_schema
-- Source: docs/DBSCHEMA.md section 22.2 (search), 05 section 7, section 23 (query_log: weekly, 90 days), C-43..C-47.
-- Depends on 0001 (extensions, schema `search`, role r_search) and 0002 (partman).
-- Creates the derived read model and its side tables. Functions (normaliser, indexer, retrieval, api wrappers) are
-- 0049 and 0050. Nothing here is a source of truth: every table can be rebuilt (product_doc, suggestion) or is a log.
--
-- Deviations from DBSCHEMA 22.2 (logged as C-43..C-47):
--   * product_doc holds STABLE text only. price_paise, mrp_paise, rating_*, stock_state, delivery_modes and
--     served_pincode_prefixes are dropped (volatile: they are joined live from the base tables at query time, so a
--     stale document can never show a wrong price or oversell). embedding + the HNSW index wait for Phase 2 (model
--     and dimension are [TBD]).
--   * tsv / title_trgm are plain columns filled by the indexer (not GENERATED): they are built from the phonetic key
--     function, which calls unaccent (STABLE, not IMMUTABLE), and a rebuild must be able to recompute them.
--   * synonym.created_by is nullable (starter rows are seeded by a migration, not by a user) and the table gains
--     phonetic key columns filled by a trigger (0049).
--   * suggestion is new (autocomplete source, precomputed).
set lock_timeout = '5s';

create extension if not exists unaccent with schema extensions;   -- diacritics (Latin); Devanagari goes through search.devanagari_to_latin

grant usage on schema search to r_search;
alter schema search owner to r_search;
grant usage on schema extensions to r_search;

-- ===== product_doc: derived, rebuildable, display-free =====
create table search.product_doc (
  product_id        uuid primary key,                    -- ref: catalog.product (no FK: rebuildable projection)
  seller_id         uuid not null,                       -- ref: parties.seller
  category_id       uuid not null,                       -- ref: catalog.category (the product's own category)
  category_ids      uuid[] not null,                     -- the category and all its ancestors (filter by any level)
  title_en          text not null,                       -- catalog.product.title (may itself be Devanagari)
  title_hi          text,                                -- product.attributes->>'title_hi' when a seller supplies one
  description       text,
  brand             text,
  attributes_text   text,                                -- flattened attribute values
  country_of_origin text not null,
  tsv               tsvector not null,                   -- weighted, over the PHONETIC form (search.phonetic)
  title_trgm        text not null,                       -- phonetic title + brand, for pg_trgm typo matching
  source_version    bigint not null,                     -- catalog.product.version when built
  src_updated_at    timestamptz not null,                -- catalog.product.updated_at when built (staleness check)
  updated_at        timestamptz not null default now()
);
create index product_doc_tsv on search.product_doc using gin (tsv);
create index product_doc_title_trgm on search.product_doc using gin (title_trgm extensions.gin_trgm_ops);
create index product_doc_seller on search.product_doc (seller_id);
create index product_doc_category_ids on search.product_doc using gin (category_ids);
create index product_doc_origin on search.product_doc (country_of_origin);

-- ===== synonym: query-time expansion only (never stored in the documents) =====
create table search.synonym (
  id              bigint generated always as identity primary key,
  term            text not null,
  equivalents     text[] not null,                       -- hi / hinglish / transliteration / English
  locale          text not null default 'hi',
  term_key        text not null default '',              -- phonetic key of term (trigger, 0049)
  equivalent_keys text[] not null default '{}',          -- phonetic keys of equivalents (trigger, 0049)
  created_by      uuid,                                  -- ref: identity.user_profile; null for migration-seeded rows
  created_at      timestamptz not null default now(),
  unique (term, locale),
  check (cardinality(equivalents) between 1 and 20)
);
create index synonym_term_key on search.synonym (term_key);
create index synonym_equivalent_keys on search.synonym using gin (equivalent_keys);

-- ===== query_log: weekly partitions, 90 days, query text is P3 =====
create table search.query_log (
  id                 bigint generated always as identity,
  at                 timestamptz not null default now(),
  user_id            uuid,                               -- ref: auth user, null for anonymous
  session_hash       bytea,
  query              text not null,                      -- P3 (behavioural): may hold PII a user typed. Never exposed raw.
  normalized         text,
  result_count       int,
  clicked_product_id uuid,
  ranking_version_id uuid,
  latency_ms         int,
  pincode_prefix     text,
  primary key (id, at)
) partition by range (at);
select partman.create_parent(
  p_parent_table => 'search.query_log', p_control => 'at', p_interval => '1 week', p_type => 'range', p_premake => 4
);
update partman.part_config set retention = '90 days', retention_keep_table = false
 where parent_table = 'search.query_log';
create index on search.query_log using brin (at);

-- ===== suggestion: precomputed autocomplete source =====
create table search.suggestion (
  key         text primary key,                          -- phonetic key of display (what a prefix is matched against)
  display     text not null,
  kind        text not null check (kind in ('query', 'category', 'product')),
  weight      int not null default 0,
  updated_at  timestamptz not null default now()
);
create index suggestion_key_prefix on search.suggestion (key text_pattern_ops);

-- ===== RLS: deny-all. Reads and writes go through the functions in 0049/0050 (security definer). =====
alter table search.product_doc enable row level security;
alter table search.synonym     enable row level security;
alter table search.query_log   enable row level security;
alter table search.suggestion  enable row level security;

-- ===== Ownership =====
alter table search.product_doc owner to r_search;
alter table search.synonym     owner to r_search;
alter table search.query_log   owner to r_search;
alter table search.suggestion  owner to r_search;
do $$
declare r record;
begin
  for r in select i.inhrelid::regclass as child from pg_inherits i where i.inhparent = 'search.query_log'::regclass loop
    execute format('alter table %s owner to r_search', r.child);
  end loop;
end $$;

-- ===== Grants: nothing for clients (only `api` is exposed) =====
revoke all on all tables in schema search from public, anon, authenticated, service_role;
revoke all on all sequences in schema search from public, anon, authenticated, service_role;
revoke all on schema search from public, anon, authenticated, service_role;
