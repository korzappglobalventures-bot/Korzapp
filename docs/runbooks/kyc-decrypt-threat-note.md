# KYC decrypt: threat note (gate for owner approval, RAZORPAY-PLAN J "S4a")

Scope: the path that turns a stored PAN or bank account number back into a plain value so that Razorpay can be given it (slice S4). Built in S4a, DBSCHEMA C-180. Written 2026-12-16. **Nothing here is live; the owner approves before any real KYC value is entered.**

## The design in five lines

1. The database holds only ciphertext (AES-256-GCM, a fresh data key per value) plus last four digits. The data key is wrapped by AWS KMS; the KMS key never leaves AWS.
2. The browser-facing function (`encrypt-kyc-field`) holds credentials that can only **Encrypt**. There is no HTTP route that returns a plain value.
3. The decrypt path is a library (`decryptKycField`) used only by `razorpay-link-seller`: it asks `api.kyc_decrypt_grant` (service-role only) for the ciphertext, then calls KMS Decrypt with a **second** credential that can only **Decrypt**, and uses the value in memory.
4. Every grant writes an audit row (who asked, which seller, which field, why, request id; never a value), is capped per minute, and a burst raises a critical alert and refuses.
5. The encryption context binds each blob to its field and its seller, so a copied or swapped blob does not decrypt.

## What each compromise can and cannot do

| Attacker holds | Can | Cannot |
|---|---|---|
| **A seller or customer browser token** | call `encrypt-kyc-field` for their own editable application (encrypt only) | run the grant (no privilege), read any ciphertext of others, decrypt anything |
| **The Supabase service-role key only** | run `api.kyc_decrypt_grant`: obtain ciphertext of approved or live sellers, up to the cap (default 20 a minute), each leaving an audit row and tripping the alert on a burst. Read any table directly anyway (the key bypasses RLS), including ciphertext | decrypt it: that needs the AWS **decrypt** key. Call `razorpay-link-seller` (needs the internal HMAC token, 60 s, bound to the body) |
| **The AWS decrypt key only** (leaked Edge secret) | call KMS Decrypt on blobs it has, but only with the exact encryption context (`field`, `seller_id`, `purpose`) and only for blobs made under this key | get ciphertext from the database (it has no database access); do it without a CloudTrail record; Encrypt or administer the key |
| **The service-role key AND the AWS decrypt key** (both Edge secrets: anyone who can read project secrets, or deploy code into the project, gets both) | fetch ciphertext through the grant (audited, capped) **or by direct table read (not audited, not capped)** and decrypt it at KMS speed. **This is the real residual risk**: project-wide secrets mean "can read secrets" = "can read every PAN and bank number" | be invisible: CloudTrail logs each Decrypt; the CloudWatch alarm fires on volume or on a non-decrypt principal |
| **A database dump or a Supabase backup** | ciphertext, key labels, last four digits | decrypt (no KMS access); learn a PAN from a dump alone |
| **An insider with Supabase dashboard access (SQL editor)** | read ciphertext; read audit rows; read the secrets if their role can | decrypt without the AWS key; rely on the audit table being tamper-proof: it is insert-only for application roles, but a superuser in the SQL editor can still alter it. Treat dashboard and database superuser access as the highest privilege |
| **An AWS administrator** | change the key policy and then grant themselves Decrypt; delete the key (data lost, 7 to 30 day wait) | read ciphertext through the key policy as written (administrators get no Encrypt/Decrypt); act without CloudTrail evidence |
| **An attacker who can deploy a function** into the production project | read all secrets (the case above) | |
| **A developer's laptop or CI** | nothing real: no production secret belongs there; dev uses a dev KEK and dev data only | |

## What the cap and the alert do and do not do

- The cap (`kyc.decrypt_max_per_minute`, developer default 20 a minute across all sellers; an approved config row changes it) limits how fast **the grant** can be drained. A refused burst is an answer, is audited, and emits one critical outbox event a minute (`payments.kyc_decrypt_burst`).
- It does **not** limit direct table reads by the service key, nor AWS-side decryption of ciphertext someone already copied. The CloudWatch alarm on KMS Decrypt volume is the control for that, and it lives in AWS (kms-setup.md step A5).
- **Nothing consumes the burst event yet.** Until a worker consumer or alert route exists for `payments.kyc_decrypt_burst`, a human must watch the outbox or rely on the AWS alarm. (Not built in S4a.)
- The cap is global, so a legitimate onboarding rush above 20 sellers a minute would be refused (each seller needs up to two decrypts). Real volume is a handful a day; raise the row if that changes.

## Controls that depend on the owner

- The key policy as in kms-setup.md (administrators without Encrypt/Decrypt; one principal each for Encrypt and Decrypt; encryption context pinned).
- CloudTrail on, tamper-proof bucket, alarm routed to a person.
- Few people with Supabase secrets access and dashboard SQL access; MFA on both AWS and Supabase.
- `APP_ENV=prod` only on the production project; the dev KEK never copied there.

## What is NOT protected

- Plain values in process memory during the call to Razorpay (a function crash dump or a debugger). They are never logged, never stored and dropped after the call, but memory is memory.
- The **last four digits** and the IFSC, which are stored readable by design.
- A seller's data once Razorpay holds it (their retention, Q26).
- Anyone with both the service-role key and the AWS decrypt key (above).
- Replay of the internal token inside 60 seconds from another isolate (the nonce store is per isolate); the provider calls are idempotent by design (RAZORPAY-PLAN D1), and the token is bound to one body.
- A malicious or mistaken change to the S4 function code: review of that function is part of S4, not this slice.
- Documents (PAN card photos) in the `kyc-documents` bucket: a different path (signed URL Edge Function, `kyc-document-url`); not covered by this envelope.
- Erasure and retention of KYC (`[VERIFY, counsel]`).

## Tests that back these statements

`supabase/functions/_shared/*.test.ts` (no value in any `console.*`, error text or stack on encrypt, decrypt and every failure path; a failed unwrap never prints the blob; PAN versus bank context binding; wrong seller; encrypt-only and decrypt-only roles; prod refuses a KEK; SigV4 vectors; internal token expiry, tamper, replay) and `supabase/tests/payments/006_kyc_decrypt_grant.test.sql` (privileges for anon, authenticated, module roles; audit row with no ciphertext; the cap, the refusal row and the single alert; the state, field and seller refusals). The pgTAP file was **written but not run** (no local database in the build session); CI is the first run.

## Decision requested from the owner

Approve, or request changes, before: the AWS and Supabase steps in kms-setup.md are carried out, and any real PAN or bank number is entered. Record the date and the approver here when done: ____________.
