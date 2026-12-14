# supabase/reference

Reference material, not migrations. Nothing in this folder is applied by the Supabase CLI or CI.

## RECONSTRUCTED-0083-0087.sql

A read-back of the live function text for the two migrations that are on hosted dev but were never pushed:

- 0083 `customisation_fields`: `api.seller_save_customisation_field`, `api.seller_delete_customisation_field`, `catalog.customisation_check`, `catalog.customisation_fields_json`, `catalog.validate_customisation`, and changes to `api.place_order` and `catalog.seller_product_json`.
- 0087 `grievance_workbench`: `api.grievance_*` and `support.grievance_transition`.

It is fully commented out, functions only, and reconstructed, so it is not the original author's SQL. Its only job is to stop a later migration from silently overwriting their work. Delete it when the real files land in `supabase/migrations/`.
