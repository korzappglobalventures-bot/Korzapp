# Roles and what each one sees (for the UI audit)

Read from the code on 2026-12-23. Roles come from `supabase/migrations/0005_seed_rbac.sql` (13 roles; the
role-to-permission mapping is marked DRAFT there) plus later keys; 44 permission keys in total
(`supabase/tests/identity/001`). The audit captures every app screen once per role variant listed in the last column.

| Role | Storefront | Seller app | Admin app | Captures needed |
|---|---|---|---|---|
| Guest (signed out) | public pages, cart; login redirect for account, orders, checkout, pay, help/new, tickets | login | login | storefront public, signed-out states |
| Customer | everything incl. account, orders, checkout, pay, help tickets | "No access" with Create store | "No access" | storefront signed-in pages |
| seller_owner | as customer | full app: Home, Orders, Products, Payments, More | "No access" | every seller screen |
| seller_staff | as customer | same screens as owner; owner-only money and store actions fail on submit | "No access" | owner-only actions as staff |
| seller_delivery_agent | as customer | Home (deliveries), Orders, More (one note); Products and Payments hidden | "No access" | agent shell, typed hidden URLs |
| super_admin | as customer | n/a | all 27 nav items | every admin screen |
| ops_admin | as customer | n/a | Reports, Orders, Returns, Delivery, Sellers, KYC, Finance (linked accounts), Coupons, Trust, Flags, Customers, Support, Synonyms, Notifications | dashboard, Finance landing tab |
| catalog_moderator | as customer | n/a | Moderation, Catalog governance, Waves, Brands, Reviews, Pages, CMS | dashboard |
| finance_maker | as customer | n/a | Catalog governance (HSN), Finance, Fees | dashboard, governance landing tab |
| finance_checker | as customer | n/a | Catalog governance (HSN), Finance, Fees, Coupons (approve) | dashboard, governance landing tab |
| support_agent | as customer | n/a | Orders, Returns, Customers, Support | dashboard, order overrides |
| grievance_officer | as customer | n/a | Grievances | dashboard |
| compliance_officer | as customer | n/a | Compliance, Audit, Notifications | dashboard |
| field_agent | as customer | n/a | Maker verifications | dashboard |

Refusal styles in use today: hidden nav item; the desk loads and says "no access"; a generic "Could not load" with
Retry (Finance, payments desks, linked accounts, go-live, seller payments and earnings for an agent); whole-app
"No access" screen; redirect to login. There is no shared Forbidden component.

Role-related UI gaps found are listed in `MISSING.md`.
