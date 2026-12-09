# scripts

Codegen and repo checks. Generated outputs are never hand-edited.

- `codegen/` generate the permission map, status machines and constants from `packages/shared` into SQL seeds and `supabase/functions/_shared`. CI fails if the diff is dirty.
- `checks/` repo checks (docs links, [TBD] audit, migration naming, lock_timeout present).
