-- 0081_seller_delete_product
-- Source: seller module audit (hard delete missing; owner decision 2026-12-14), docs/DBSCHEMA.md 7 (catalog), 29.1 (C-84). Depends on 0057, 0060, 0073.
--
-- api.seller_delete_product(product, expected_version, key): PERMANENT deletion of a product that never got anywhere. The owner's rule:
--   * the caller is the shop OWNER (parties.seller.owner_user_id), not staff;
--   * the product is a draft or a rejected one (invalid_state otherwise: published, in review, paused and archived products are archive-only);
--   * it was NEVER published: no listing of it has a published_at (was_published). A rejected product that was live once, resumed and then rejected is
--     therefore not deletable;
--   * no order line refers to it or to one of its variants (has_orders), and no variant sits in a cart (in_cart).
-- TECHNICAL LIMIT (narrower than the owner's rule, reported): inventory.stock_movement is append-only and refers to inventory.stock, so a variant whose
-- stock was EVER set (even to 0) cannot be removed; such a product answers has_stock_history and stays archive-only. Stock is the one thing a draft can
-- already have. Changing the inventory ledger to allow it was not done on purpose.
-- It deletes: the variants, their price rows and price history, the product's customisation fields, its photo rows (product and variant), its listing
-- row(s) (draft or rejected only), wishlist / recently-viewed rows and the search document, then the product. The answer lists the photo STORAGE PATHS so the
-- app can delete the files with the storage API (the seller's delete policy covers their own folder); the database cannot delete storage objects.
-- One audit row (catalog.product.delete: title, status, seller). Idempotent by key; a replay returns the same body. Any other reference that blocks the
-- delete (a review, a question) answers has_references instead of a raw foreign-key error.
-- Error codes (P0001): not_authenticated, invalid_input, not_found, forbidden, stale_version, invalid_state, was_published, has_orders, in_cart,
-- has_stock_history, has_references, idempotency_conflict.
set lock_timeout = '5s';

create function api.seller_delete_product(p_product_id uuid, p_expected_version int, p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_scope text; v_hash bytea; v_replay jsonb; p catalog.product%rowtype; v_skus uuid[]; v_paths text[]; v_body jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_product_id is null or p_expected_version is null or p_expected_version < 1 or p_idempotency_key is null
     or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_scope := 'seller_delete_product:' || v_uid::text;
  v_hash := sha256(convert_to(jsonb_build_object('p', p_product_id, 'v', p_expected_version)::text, 'UTF8'));
  v_replay := parties.idem_claim(v_scope, p_idempotency_key, v_hash);
  if v_replay is not null then return v_replay; end if;

  p := catalog.lock_product(p_product_id);                                         -- not_found unless the caller's seller owns it; seller must be active
  if not exists (select 1 from parties.seller s where s.id = p.seller_id and s.owner_user_id = v_uid) then
    raise exception 'forbidden' using errcode = 'P0001';                           -- owner only for now
  end if;
  if p.version <> p_expected_version then raise exception 'stale_version' using errcode = 'P0001'; end if;
  if p.status not in ('draft', 'rejected') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if exists (select 1 from catalog.listing l where l.product_id = p.id and l.published_at is not null) then
    raise exception 'was_published' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(k.id), '{}') into v_skus from catalog.sku k where k.product_id = p.id;
  if exists (select 1 from oms.order_item i where i.product_id = p.id or i.sku_id = any (v_skus)) then
    raise exception 'has_orders' using errcode = 'P0001';
  end if;
  if exists (select 1 from cart.cart_item c where c.sku_id = any (v_skus)) then
    raise exception 'in_cart' using errcode = 'P0001';
  end if;
  if exists (select 1 from inventory.stock st where st.sku_id = any (v_skus)) then
    raise exception 'has_stock_history' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(replace(m.storage_path, 'product-media/', '')), '{}') into v_paths from catalog.media m
   where (m.owner_type = 'product' and m.owner_id = p.id) or (m.owner_type = 'sku' and m.owner_id = any (v_skus));
  begin
    delete from catalog.media m where (m.owner_type = 'product' and m.owner_id = p.id) or (m.owner_type = 'sku' and m.owner_id = any (v_skus));
    delete from pricing.price where sku_id = any (v_skus);
    delete from pricing.price_history where sku_id = any (v_skus);
    delete from catalog.sku where product_id = p.id;
    delete from catalog.customisation_field where product_id = p.id;
    delete from catalog.listing where product_id = p.id;
    delete from growth.wishlist_item where product_id = p.id;
    delete from growth.recently_viewed_item where product_id = p.id;
    delete from search.product_doc where product_id = p.id;
    delete from catalog.product where id = p.id;
  exception when foreign_key_violation then
    raise exception 'has_references' using errcode = 'P0001';
  end;
  insert into audit.audit_log (actor_id, actor_role, action, target_type, target_id, request_id, before, after)
  values (v_uid, 'seller', 'catalog.product.delete', 'catalog.product', p.id::text, nullif(current_setting('app.request_id', true), ''),
          jsonb_build_object('title', p.title, 'status', p.status, 'seller_id', p.seller_id, 'variants', cardinality(v_skus)), null);
  v_body := jsonb_build_object('product_id', p.id, 'deleted', true, 'image_paths', to_jsonb(v_paths));
  perform parties.idem_done(v_scope, p_idempotency_key, v_body);
  return v_body;
end $$;

revoke all on function api.seller_delete_product(uuid, int, text) from public, anon, service_role;
grant execute on function api.seller_delete_product(uuid, int, text) to authenticated;
