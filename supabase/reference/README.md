# supabase/reference

Reference material, not migrations. Nothing in this folder is applied by the Supabase CLI or CI.

## RECONSTRUCTED-0083.sql

A read-back of the live function text for migration 0083 `customisation_fields`, which is on hosted dev but was never pushed: `api.seller_save_customisation_field`, `api.seller_delete_customisation_field`, `catalog.customisation_check`, `catalog.customisation_fields_json`, `catalog.validate_customisation`, and changes to `api.place_order` and `catalog.seller_product_json`.

It is fully commented out, functions only, and reconstructed, so it is not the original author's SQL. Its only job is to stop a later migration from silently overwriting their work. Delete it when the real file lands in `supabase/migrations/`.
