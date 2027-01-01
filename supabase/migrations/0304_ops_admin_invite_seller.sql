-- 0304_ops_admin_invite_seller: an ops_admin may create a seller's account and store application (the admin "Add a seller" / invite screen).
-- docs/DBSCHEMA.md C-304 (owner request 2026-12-31: "seller invite screen banao, ops_admin bhi kar sake").
--   * The screen (/sellers/new), the Edge Function create-seller-auth-user and api.create_seller_application already exist (0053, 0275) and are
--     gated on the permission key sellers.onboard_assisted, held until now by field_agent and super_admin only. This migration gives the SAME key
--     to ops_admin. Nothing else changes: no function is replaced, no table or column is added.
--   * What the person creates: the seller's own phone-login account and a draft application in status `applied` (shop name, tax segment, state).
--     The seller signs in with that number (OTP), which proves the number is theirs, and adds PAN, bank, documents and consent in the seller app.
--     The admin never receives the seller's PAN, bank or documents.
--   * Maker-checker is unchanged: api.review_seller refuses an approver who is the owner or created_by (0053), so an ops_admin who invited a seller
--     cannot approve that same seller; another reviewer must.
--   * Side effect, by design of the existing key: the creator of a seller also passes the "agent" branch of the onboarding reads and writes for THAT
--     seller only (created_by = caller and the key). An ops_admin can therefore also open the application of a seller they invited.
--   * The audit row written by api.create_seller_application names the role 'field_agent' for any assisted creation (0053 text); the actor id is right.
--   * A DRAFT mapping like the rest of 0005: the client confirms which roles may invite sellers (PHASES section 15).
set lock_timeout = '5s';

insert into identity.permission (role_id, code) values
  ('00000000-0000-7000-9000-000000000006', 'sellers.onboard_assisted')
on conflict do nothing;
