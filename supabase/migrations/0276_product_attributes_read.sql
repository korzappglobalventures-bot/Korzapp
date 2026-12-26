-- 0276_product_attributes_read: the category attributes of a public product, with their labels, for the product page.
-- docs/DBSCHEMA.md C-276. Depends on 0007 (catalog.attribute, product), 0072 (catalog.applicable_attributes, attribute_problems).
--
-- Why a separate read and not a change to api.get_product: that function carries prices, stock, delivery and customisation and is replaced by
-- several migrations (latest text 0083); adding a display block to it means replacing money-adjacent code for a table of facts. api.get_product
-- already returns the raw `attributes` object (code -> value) with no labels, so the page could not show "FSSAI number: ..." without a second
-- read of the definitions. This function returns only the labelled values.
--
-- api.get_product_attributes(p_product_id uuid) -> {attributes: [{code, label, type, value}]}
--   visible only when the product page is public NOW, the same rule as api.get_product: listing 'live', product 'published', category active,
--   seller 'approved'. Unknown, draft, paused and hidden products give the same not_found.
--   rows: the attributes that apply to the product's category (its own and every ancestor's, 0072), required ones first then by label, that
--   HAVE a value: a text value that is empty after trimming, a null, and a value that fails the type check of its definition (a text over 200
--   characters, a number that is not a number, an enum value not in the list) are left out, so the page never shows a blank or a broken row.
--   keys the category does not define (the old `title_hi` search key, a value kept after a category change) are never returned.
--   value: the stored JSON value (string, number or boolean); the storefront words true and false in the visitor's language.
-- Never returned: seller, person, price, stock or any tax identifier. Granted to anon and authenticated (public browse); not to service_role or
-- PUBLIC. Attribute LABELS are English only (catalog.attribute has no Hindi column).
--
-- Errors (SQLSTATE P0001, message = code): invalid_input (null id), not_found.
set lock_timeout = '5s';

create function api.get_product_attributes(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_category uuid;
  v_attrs    jsonb;
  v_bad      text[];
begin
  if p_product_id is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select p.category_id, p.attributes
    into v_category, v_attrs
    from catalog.product p
    join catalog.listing l   on l.product_id = p.id and l.status = 'live'
    join catalog.category c  on c.id = p.category_id and c.active
    join parties.seller sel  on sel.id = p.seller_id and sel.status = 'approved'
   where p.id = p_product_id and p.status = 'published';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  v_bad := catalog.attribute_problems(v_category, v_attrs);

  return jsonb_build_object('attributes', coalesce((
    select jsonb_agg(jsonb_build_object('code', a.code, 'label', a.label, 'type', a.type, 'value', v_attrs -> a.code)
                     order by a.required desc, a.label, a.code)
      from catalog.applicable_attributes(v_category) a
     where jsonb_typeof(v_attrs -> a.code) in ('string', 'number', 'boolean')
       and not (jsonb_typeof(v_attrs -> a.code) = 'string' and btrim(v_attrs ->> a.code) = '')
       and not (a.code = any (v_bad))), '[]'::jsonb));
end $$;

revoke all on function api.get_product_attributes(uuid) from public, anon, authenticated, service_role;
grant execute on function api.get_product_attributes(uuid) to anon, authenticated;
