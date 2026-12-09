# supabase

Schema truth lives here. Gate G1-G5 (`docs/ARCHITECTURE.md` 5.1) decides Supabase vs RDS/Aurora. The folder name stays; money tables avoid Supabase-only features so a move is a `pg_dump`.

```
migrations/  NNNN_<module>_<change>.sql, one concern each, `set lock_timeout = '5s'`, expand -> migrate -> contract.
             Order and file names: docs/DBSCHEMA.md section 26. Indexes use CREATE INDEX CONCURRENTLY in their own migration.
functions/   Edge Functions (webhooks, auth hooks, integrations). Shared Deno code in _shared/ (generated parts are never hand-edited).
tests/       pgTAP by module: every RPC, cross-seller isolation, direct writes to protected tables fail, illegal transitions rejected.
seed/        seed data (roles, permissions, ledger chart of accounts, transitions, config keys with [TBD] values). DBSCHEMA.md section 25.
```

NEVER write money, stock, order status or ledger from a client; only `security definer` RPCs in the `api` schema (D-rules in `docs/05-system-design.md`).
