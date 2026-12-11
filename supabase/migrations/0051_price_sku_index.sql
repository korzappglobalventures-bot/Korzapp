-- 0051_price_sku_index
-- Found by the search load test (30,000 products, DBSCHEMA C-50): the only index on pricing.price that can answer
-- "the current price of this SKU" is the exclusion constraint's GiST index (sku_id, valid) from btree_gist. A probe
-- `sku_id = $1 and valid @> now()` read ~520 buffers (about 3 ms) instead of a handful, because btree_gist on uuid has a
-- poor split penalty and an equality probe has to visit most of the index. Joining live prices for 1000 search
-- candidates therefore took 5-7 s. A plain btree on sku_id makes the same probe 3-4 buffers. The exclusion
-- constraint stays (it enforces no overlapping prices); this index only serves reads.
-- The planner still prefers the GiST index for a per-row LATERAL probe even with this index present, so readers that
-- join prices for many SKUs collect the SKU ids first and use `sku_id = any (array(...))` (see search.live_rows, 0050):
-- that form uses this btree (45 ms for 1000 products instead of 3.5 s). The `coalesce(valid @> now(), false)` spelling of the
-- validity test keeps the range test out of the index qual (same result, no GiST range probe).
set lock_timeout = '5s';
create index price_sku_id on pricing.price (sku_id);
