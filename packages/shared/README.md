# packages/shared

types, permission map, status machines, constants, zod validation, money and tax helpers, fee engine, RPC wrappers.

ONE source for permission keys, status machines, rate and fee constants, error codes and event names. Generated into the panels, RPC checks (SQL seeds) and Edge Functions (`supabase/functions/_shared`). NEVER hand-maintain a second copy. `fee-engine` is the TS mirror of `pricing.compute_order_item_economics` (parity test on 10k randomised carts). Regexes and limits (IFSC, UPI, GSTIN, PAN, pincode, phone, HSN) live in `validation` and are imported by both the form and the RPC validator. Money is bigint paise, rates int basis points.
