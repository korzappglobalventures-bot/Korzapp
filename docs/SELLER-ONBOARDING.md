# Seller onboarding and KYC

Status: schema built (`0046`, C-40 to C-42) and read RPCs built (`0047`, C-43, with the Edge Function `kyc-document-url`). Screens built (read-only): seller `/onboarding` (create form), `/onboarding/status` (tracker, details, document list) and admin `/kyc` (queue). The create form calls `api.create_seller_application`, which does not exist until the onboarding write migration (planned as `0048`, but search took 0048 to 0052: use the next free number, 0053), so it shows "not available yet" until then. Write and review RPCs are built in `0053` (C-53, in the repo, not applied to hosted dev; payload gains `missing`, document `reason`, and `required_documents` is read from config `kyc.required_documents`, empty until the client decides). The two Edge Functions `create-seller-auth-user` and `encrypt-kyc-field` are in the repo (not deployed; encryption is dev-key only, `APP_ENV` must be dev or test). Screens built: seller details form (PAN via the encrypt function), document upload, consent and submit; admin review at `/kyc/$sellerId` (view document, verify or reject with a reason, approve, ask for info, reject). The agent-assisted create screen (calls `create-seller-auth-user`) and the Hindi review are not built yet. Source of truth for scope is PRD §11 (Onboarding and KYC, Seller management and KYC queue); this file records the decisions and the next specs.

Every value marked **[TBD]** is a question for the client, the CA or the lawyer. It is not a default.

## 1. Decisions (owner, 2026-12-11)

| Topic | Decision |
|---|---|
| Who starts it | Self-serve (the seller) and assisted (a field agent, one visit). Both paths go through the same RPCs and the same states. |
| States | PRD names: `applied → kyc_pending → approved → live → warned → on_hold → suspended → closed`, plus `kyc_info_needed` (a status, not a flag) and `rejected` (kept for a KYC rejection; owner to confirm). C-40. |
| Edges seeded | `applied → kyc_pending` (owner), `kyc_pending → kyc_info_needed` and `kyc_pending → rejected` (`sellers.kyc.review`, reason required), `kyc_info_needed → kyc_pending` (owner), `kyc_pending → approved` (0014). `approved → live` is not seeded: what makes a seller live is **[TBD]**. |
| Reviewer | Needs `sellers.kyc.review` at AAL2 (platform role). The approver is never the owner and never `created_by`. |
| Field agent | Existing role `field_agent` (permission `sellers.onboard_assisted` only, no review). Platform role, so TOTP 2FA and an email on the auth account are required (0040, C-33). An agent acts only on sellers they created. |
| PAN and bank | Application-level envelope encryption (05 §39, KMS). The database receives ciphertext only: encryption runs in an Edge Function or the worker, never in an api RPC. Dev key only until the AWS KMS and vault exist; no real PAN or bank number before then. Columns: `pan_enc` + `pan_last4`. C-41. |
| Documents | Private bucket `kyc-documents`. Upload by the owner or the creating agent (AAL2) while the status is `applied` or `kyc_info_needed`. Viewing only through signed URLs minted by an Edge Function. Never by SQL. |
| Seller without a login yet | A service-role Edge Function creates the auth user from the seller's phone, then the DB function creates the seller with that user as owner and `created_by` = the agent. The seller signs in later with an OTP and gets the same account. |
| Consent | DPDP consent is captured when the agent collects data (event kind `consent_recorded`). Wording and retention: **[TBD]**. |

## 2. Flows

**Self-serve.** Phone OTP login → "Create your store" → application (steps) → documents → agreement → submit → status tracker. A reviewer decides within the 24-hour target (PRD §11): approve, ask for info (with a reason and fix hints), or reject (with a reason).

**Assisted.** The agent (AAL2) opens "New seller" in the admin app: phone, name, segment → the Edge Function creates the auth user → the DB creates the application (`created_by` = agent) → consent is recorded → the agent fills the form and uploads documents with the seller present → submit. The seller signs in later by OTP and sees the same application. The agent can no longer act once the application leaves `applied` or `kyc_info_needed`.

## 3. What is not built yet

| Piece | Owner of the work | Notes |
|---|---|---|
| `0046` schema | done | status names, PAN columns, `created_by`, events, bucket, upload check |
| Edge Function: create seller auth user from phone (service role) | next | agent only; AAL2 check inside |
| Edge Function / worker: encrypt PAN and bank number, return ciphertext + last4 | next | dev key only |
| Edge Function: signed URLs for KYC documents | next | caller must be the owner, the creating agent or a reviewer with `sellers.kyc.review` at AAL2 |
| Write RPCs (create application, update application, add document, record consent, submit, resubmit, review) | next migration after 0047 or with it | idempotency key, optimistic `version`, audit and an event row each |
| `0047` read RPCs | spec below | |
| Screens | after the RPCs | spec below |

## 4. Migration 0047: read RPCs (built; deviations from this spec are in DBSCHEMA C-43)

Both are `security definer`, `set search_path = ''`, EXECUTE for `authenticated` only, error codes as P0001 messages like the other `api` RPCs. Neither returns a plaintext PAN or bank number, ever.

### 4.1 `api.get_my_application(p_seller_id uuid default null) returns jsonb`

Who may call it: the seller's owner, or the field agent who created the seller (`created_by = auth.uid()` and `api.has_permission('sellers.onboard_assisted')`, which needs AAL2). Anyone else gets `not_found` (existence is not revealed). With a null id it resolves the caller's single seller, like `get_my_store`; if the caller has several, `invalid_input`.

Returns:

```
{ seller_id, status, version,
  display_name, legal_name, tax_segment, home_state_code,
  gstin, enrolment_number, udyam_number,
  pan_last4,                               -- never pan_enc
  bank: { holder, ifsc, account_last4, status } | null,
  warehouse: { label, address, pincode } | null,
  documents: [ { id, doc_type, status, reason?, created_at } ],   -- no storage_path
  required_documents: [ doc_type ],        -- [TBD] rule per segment, see §6
  consent: { recorded: bool, at? },
  info_request: { reason, at } | null,     -- the latest kyc_info_needed event reason
  decision: { outcome: 'approved' | 'rejected', reason?, at } | null,
  can_edit: bool,                          -- status in (applied, kyc_info_needed) and the caller may act
  can_submit: bool,                        -- can_edit and every required document present and consent recorded
  timeline: [ { kind, to_status, at } ] }  -- from seller_application_event, no internal detail
```

Errors: `not_authenticated`, `invalid_input`, `not_found`.

### 4.2 `api.kyc_queue(p_status text default 'kyc_pending', p_limit int default 25, p_after jsonb default null) returns jsonb`

Requires `sellers.kyc.review` through `api.has_permission` (AAL2). Anyone without it gets `forbidden`. `p_status` is one of `kyc_pending`, `kyc_info_needed`, `approved`, `rejected`. `p_limit` is 1 to 50 (default 25); more is `invalid_input`.

Keyset pagination, not offset. Order: `(submitted_at, seller_id)` ascending, oldest first, so ageing is visible. The cursor is `{ "submitted_at": "...", "seller_id": "..." }`, `p_after` returns rows strictly after it. `submitted_at` is the `created_at` of the latest `submitted` or `resubmitted` event (index `seller_application_event (seller_id, created_at, id)` plus the `status = 'kyc_pending'` partial index).

Returns:

```
{ items: [ { seller_id, display_name, legal_name, tax_segment, home_state_code,
             gstin, enrolment_number, udyam_number, pan_last4, bank_last4,
             created_by_is_agent: bool, submitted_at, age_hours, document_count, documents_pending },
           ... ],
  next: { submitted_at, seller_id } | null }
```

Masked data only: no `pan_enc`, no account number, no phone, no storage paths. The reviewer opens documents through the signed-URL Edge Function.

### 4.3 Signed URLs (not SQL)

Built as `api.access_kyc_document(document_id)` (the check and the audit row, called with the caller's JWT) plus the Edge Function `supabase/functions/kyc-document-url` (signs the path the database returned). The check covers the owner, the creating agent at AAL2, or a reviewer with `sellers.kyc.review` at AAL2; the function then mints a signed URL with a short life (**[TBD]**, a technical value to be fixed with the function, not a business rule), and writes an access row to `audit.audit_log` (who viewed which document). The buckets stay private.

### 4.4 pgTAP for 0047 (to write with it)

Owner and agent see their own application and never another's; a second agent gets `not_found`; AAL1 agent gets `not_found`; reviewer without AAL2 gets `forbidden`; payload contains no `pan_enc`, no full account number and no `storage_path`; keyset pages do not skip or repeat rows when two sellers share a `submitted_at`; limit bounds.

## 5. Screens

Common to all screens: visible labels (no placeholder-only), errors under the field, 48 px touch targets, skeleton then content, no optimistic update (wait for the RPC), en and hi from the start, idempotency key reused on a retry of the same step.

### 5.1 Seller app

**A. "Create your store"** (route `/onboarding`; shown instead of the empty state when the user has no seller)

```
 Create your store
 ┌──────────────────────────────┐
 │ Store name *                 │  3 to 60 characters
 │ [______________________]     │
 │ Your tax registration *      │  A, B or C, plain-language labels [TBD wording, CA]
 │ ( ) Regular GST  ( ) Composition  ( ) Not registered │
 │ State *  [ Rajasthan      v ] │
 │ [ Continue ]                 │
 └──────────────────────────────┘
```
Errors: `nameLength`, `segmentRequired`, `stateRequired`, `network` (retry keeps the key), `forbidden`, `already_has_store`.

**B. Application form** (`/onboarding/apply`, step list with a progress line; every step saves on Continue)
1. Business: legal name, GSTIN (segment A) or e-commerce enrolment number (segment C), Udyam number (segment C), PAN. PAN goes to the encrypt function first; the form keeps only `pan_last4` for display.
2. Pickup address: label, address lines, 6-digit pincode, map pin **[TBD map provider]**.
3. Bank account: holder name, IFSC, account number (sent to the encrypt function first), verification method **[TBD: penny-drop or a document]**.
4. Documents: one row per required document (see §6): status chip, "Take photo" / "Choose file", replace until submitted. Types: pdf, jpg, png, webp, up to 5 MiB each.
5. Agreement: e-signed agreement with the truthfulness undertaking **[TBD text and e-sign vendor]**.
6. Review and submit: read-only summary with PAN as `XXXXXX234F` style masking; Submit is disabled until `can_submit`.
Errors per field: `gstinInvalid`, `panInvalid`, `ifscInvalid`, `pincodeInvalid`, `fileTooLarge`, `fileType`, `uploadFailed`, `staleVersion` (Reload), `notEditable` (status moved on), `consentMissing` (assisted), `duplicateGstin`.

**C. Status tracker** (`/onboarding/status`)

```
 Your application                      [ In review ]
 ○ Submitted        12 Dec, 10:02
 ● In review        decision within 24 hours   (hours since submit)
 ○ Decision
 [Needs info card: the reason + Fix and resubmit]   (kyc_info_needed)
 [Rejected card: the reason]                        (rejected; reapply rule [TBD])
 [Approved card: Go to your store]                  (approved)
```
States: skeleton, load error with Try again, empty (no application, link to A).

### 5.2 Admin app

**D. KYC queue** (`/kyc`, permission `sellers.kyc.review`, AAL2; the existing role gate applies)

```
 KYC queue    [ In review | Needs info | Approved | Rejected ]
 ┌ Name · segment · state · age ────────────────────────┐
 │ Rangoli Home Studio   A  RJ   9 h   2/4 docs         │  oldest first
 │ ...                                                  │
 └ [ Load more ] ───────────────────────────────────────┘
```
Row age turns into a warning chip when over the ageing threshold **[TBD hours]** (target decision is 24 hours, PRD §11). Empty state "Nothing waiting", error with Try again.

**E. Application review** (`/kyc/:sellerId`)
Left: the masked application (PAN `XXXXXX234F`, bank `XXXX1234`). Right: documents with a viewer that opens a signed URL, per-document Verify / Reject (with a reason), pre-check results (GSTIN, PAN-GSTIN match, Udyam, duplicates: **manual ticks at launch, vendor lookups later**). Decision panel: Approve, Ask for info (reason required), Reject (reason from a template, **[TBD templates]**). Errors: `forbidden`, `notReviewable` (status changed), `makerChecker` (you created or own this seller), `reasonRequired`, `staleVersion`, `network`.

**F. New seller (agent)** (`/sellers/new`, `sellers.onboard_assisted`, AAL2)
Phone, name, segment → consent screen (read the notice to the seller, tick "seller agreed", **[TBD wording]**) → the same application form as B, on the seller's behalf → submit. Errors: `phoneInvalid`, `phoneAlreadyHasStore`, `consentRequired`, `notYourSeller`.

### 5.3 i18n keys (new namespace `onboarding`, en and hi; Hindi needs native review)

Seller: `title`, `create.title`, `create.name`, `create.segment`, `create.segmentA`, `create.segmentB`, `create.segmentC`, `create.state`, `create.continue`, `step.business`, `step.address`, `step.bank`, `step.documents`, `step.agreement`, `step.review`, `fields.legalName`, `fields.gstin`, `fields.enrolment`, `fields.udyam`, `fields.pan`, `fields.ifsc`, `fields.accountNumber`, `fields.accountHolder`, `fields.pincode`, `docs.takePhoto`, `docs.chooseFile`, `docs.replace`, `docs.status.uploaded`, `docs.status.verified`, `docs.status.rejected`, `submit`, `submitting`, `tracker.title`, `tracker.submitted`, `tracker.inReview`, `tracker.decision`, `tracker.needsInfo`, `tracker.fixAndResubmit`, `tracker.rejected`, `tracker.approved`, `tracker.goToStore`, `errors.nameLength`, `errors.segmentRequired`, `errors.stateRequired`, `errors.gstinInvalid`, `errors.panInvalid`, `errors.ifscInvalid`, `errors.pincodeInvalid`, `errors.fileTooLarge`, `errors.fileType`, `errors.uploadFailed`, `errors.staleVersion`, `errors.notEditable`, `errors.duplicateGstin`, `errors.network`, `errors.forbidden`, `errors.unknown`.
Admin: `queue.title`, `queue.tabs.pending`, `queue.tabs.infoNeeded`, `queue.tabs.approved`, `queue.tabs.rejected`, `queue.empty`, `queue.age`, `queue.docs`, `queue.loadMore`, `review.title`, `review.verify`, `review.reject`, `review.approve`, `review.askInfo`, `review.reasonLabel`, `review.templates`, `review.preChecks`, `review.openDocument`, `errors.notReviewable`, `errors.makerChecker`, `errors.reasonRequired`, `agent.newSeller`, `agent.phone`, `agent.consentTitle`, `agent.consentTick`, `errors.phoneInvalid`, `errors.phoneAlreadyHasStore`, `errors.consentRequired`, `errors.notYourSeller`.

## 6. Open questions

**Client / CA / lawyer**
1. Required documents per segment and per category (FSSAI, BIS, EPR). PRD §11 lists the kinds but not the per-segment rule. The `required_documents` list and `can_submit` cannot be built until this is decided. **[TBD]**
2. Is bank verification a penny-drop (needs a vendor and keys) or a cancelled-cheque/passbook document? **[TBD]**
3. DPDP consent text and retention period for KYC documents. **[TBD, client + lawyer]**
4. Which segments are allowed at launch and when segment C needs its enrolment number (PHASES P0-8, decision row 24). **[VERIFY, CA]**
5. May a rejected seller reapply, and when? Is `rejected` the right terminal state? **[TBD]**
6. Ageing threshold for the queue and reject-reason templates. **[TBD]**
7. E-signed agreement text and e-sign vendor. **[TBD]**

**Owner**
1. Confirm keeping `rejected` as a status beyond the PRD machine (C-40).
2. What makes a seller `live` (the `approved → live` edge)? Until decided, consumers keep `status = 'approved'`.
3. Order of work: write RPCs + Edge Functions first, or the read RPCs (0047) first.

**Infrastructure (P0)**
1. AWS KMS and secrets vault for the real PAN and bank encryption key; until then dev key only and no real data.
2. KYC vendor (Surepass or Signzy) contract and keys, GSP access for GSTIN and enrolment lookups: manual review at launch until then.
