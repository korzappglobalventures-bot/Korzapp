# Parallel lanes: who may touch what, and which numbers are reserved

Several Claude chats work at the same time, each in its own git worktree, and push straight to main (there is no pull-request workflow). This page keeps them from colliding. Set up 2026-12-15 with the owner's approval.

## Rules

1. **At most four chats at once.** More chats cost more in rebases and number collisions than they save.
2. **Each chat has one lane** (table below). A chat edits only the files its lane owns. If it needs a file outside its lane, it stops and says so in its report; a small separate commit after the owning chat has pushed is the usual fix.
3. **Reserved numbers.** While a lane is listed here, its chat uses the migration numbers and `C-n` rows reserved for it, instead of "highest on origin/main plus one". Numbers in a range that a chat does not need stay unused (a gap is fine; never reuse a number someone else holds). When a range is used up, or a lane is not listed, the old rule applies: `git fetch`, take the highest migration file on origin/main and the highest version recorded on hosted dev (read-only), plus one, and check again right before the push. CI still fails on duplicate migration numbers and duplicate `| C-nn |` rows.
4. **Applying out of order.** `apps/worker/_run-migrations.mjs` refuses an unapplied version that is lower than the highest applied one. With reserved ranges this will sometimes happen (a lower lane applies after a higher one). Then, and only then, use `--allow-out-of-order`, after checking that the effects are really missing on hosted dev and that the file does not replace a function that a higher, already applied migration also replaces. Record the version AND the name by hand. Never `supabase db push`.
5. **One push at a time for anything with a migration.** Push, wait for the 6 CI checks and the 3 Vercel checks, then tell the next chat to push. A push to main no longer cancels an earlier commit's CI run (see `.github/workflows/ci.yml`), so every commit on main ends with a real result.
6. **A replaced function starts from its LATEST text on origin/main**, not from the file that created it.

## Reserved numbers (migration file, `C-n` row)

| Lane | Migration | C-n | Status |
|---|---|---|---|
| Admin customers directory | 0127 | C-131 | renumbered from 0116 / C-120 (the compliance desk took them); done in the repo, from the spare range |
| Product image variants | 0117 | C-121 | applied to hosted dev |
| Delivery fee (Part B) | 0118 | C-122 | in flight, renumbers from 0116 / C-120 |
| Kill switches and flags (took the range the compliance desk did not need; it used 0116) | 0119 to 0120 | C-123 to C-124 | built, in the repo |
| Returns (R1 0121, R2 0132, sweep rule 0133, R3 claims 0134, follow-ups 0135) | 0121 to 0122, 0132 to 0138 | C-125, C-136 to C-139 | 0121 to 0135 in the repo; R4 (COD, `docs/RETURNS-COD-PLAN.md`): the destination slice is in the repo as **0286 / C-286** (it replaces `compliance.build_export` from the 0260 text, so it had to number after 0260; 0136 to 0138 stay unused); the finance queue is **0288 / C-288** (in the repo; 0287 / C-287 went to the per-product COD toggle of another chat); the books, credit note and recovery take the next free numbers |
| Search read model (seller mark, rating filter) | 0123 to 0124 | C-127 to C-128 | after image variants has merged |
| Admin reports, catalog governance | 0125 to 0126 | C-129 to C-130 | admin reports uses 0125 / C-129 (built, in the repo); 0126 / C-130 left for catalog governance |
| Fee engine (commission lookup, rates, requests, bulk) | 0130 to 0131 (0132 spare) | C-134 to C-135 (C-136 spare) | in flight, slice 1 then slice 2 |
| Coupons and promotions (model + admin desk, pricing rule, books and refunds, seller discounts, abuse) | 0160 to 0165 | C-160 to C-165 | slices 1 (0160), 2 (0161, 0162) 3 (0163) and 4 (0164) built; 0165 unused |
| Payments (Razorpay: provider, checkout, refunds, linked accounts, transfers, reconciliation) | 0170 to 0189, S7 = 0192, S6 = 0193, S4 = 0197, S5 = 0198 and 0199, desks = 0204, dead-letter alert = 0205 | C-166 to C-175, S7 = C-192, S6 = C-193, S4 = C-197, S5 = C-198 and C-199 | plan only (`docs/RAZORPAY-PLAN.md`); C-166 to C-168 used by the plan; S1 = 0170 / C-169 (in the repo, not applied); S5a = 0175 / C-170 (in the repo); **S4a = 0180 / C-180 (in the repo; 0172 to 0174 were taken by hyperlocal H2 to H4, so S4 must take a number from 0181 up or check again); S2 = 0184 / C-184 (in the repo, not applied; 0182 was taken by hyperlocal screens, 0183 / C-183 is S3)**; S3 = 0183 / C-183 (in the repo, not applied); **0189 / C-189 = follow-ups (prepaid.disabled enforced in place_order, returns overdue flag, seller route_managed, admin Flags entry; in the repo, not applied)** ; **S4 (linked accounts) = 0197 / C-197 (in the repo, not applied; written as 0195 and renumbered after hyperlocal took 0195 and 0196; S5 takes the numbers beside it, keep `payments.linked_account.seller_id`, `pa_account_id` and the state value `activated` stable)** |
| Payments S8 (cutover readiness, mock latch) | 0203 | C-203 | in the repo, NOT applied; numbered after 0202 / C-202 |
| Spare | 0127 to 0129 | C-131 to C-133 | for fixes and follow-ups |

After 0129 / C-133, or for a lane not in the table, use the highest-plus-one rule.

## Lanes (files a chat may edit)

| Lane | Owns | Must not touch |
|---|---|---|
| Storefront | `apps/storefront/**`, `packages/ui` product components | `search.*` functions, `apps/seller`, `apps/admin` |
| Search | `search.*` migrations and functions, `tests/search/**`, search code in the storefront (`features/search`) | other storefront features, other apps |
| Admin desk (one chat per desk) | `apps/admin/src/features/<desk>/**`, its route files, its migration | other desks, `features/auth`, `features/shell` |
| Seller app | `apps/seller/**` | storefront, admin |
| Delivery and checkout | `oms.*`, `parties.delivery_*`, checkout code in the storefront (`features/checkout`) | search, admin desks |
| Docs | `docs/**` only | code |
| Cross-cutting (shared packages, CI, tests/e2e helpers) | one chat at a time, announced in the owner's chat | everything else while it runs |

Shared files that several chats edit (`docs/DBSCHEMA.md`, `docs/PHASES.md`, `CLAUDE.md`): add rows and lines, never rewrite another chat's lines; expect a merge conflict at push time and keep both sides.

## Using subagents inside a chat

Work that shares no state can run in parallel in isolated worktrees: the UI, the pgTAP tests, the unit tests and the docs of one feature. Work that shares state must be serial: writing and applying the migration to hosted dev, and the push. A subagent must never write to hosted dev.
