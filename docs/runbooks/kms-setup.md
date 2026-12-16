# KMS setup for KYC fields (owner steps)

Status: **not done**. Everything in the repo is built and tested against a fake KMS (`supabase/functions/_shared/kms.ts`, DBSCHEMA C-180). No AWS call has ever been made. Until the steps below are finished and `docs/runbooks/kyc-decrypt-threat-note.md` is approved, **no real PAN or bank number may be entered** (PHASES §15 #102).

No secret value belongs in this file, in the repo, in a ticket or in a chat. Values go straight into the Supabase and AWS consoles.

## What you are setting up

- One AWS KMS **symmetric** key in **ap-south-1 (Mumbai)** (data stays in India). It wraps a 32-byte data key per PAN or bank number. The key never leaves KMS.
- **Two IAM principals** (IAM users with access keys, or one role each if you later move off long-lived keys):
  - `korza-kyc-encrypt`: may only call `kms:Encrypt` on that one key. Used by `encrypt-kyc-field` (the browser-facing function). It cannot reveal anything.
  - `korza-kyc-decrypt`: may only call `kms:Decrypt` on that one key. Used only by the Edge Function that links sellers to Razorpay (`razorpay-link-seller`, slice S4).
- CloudTrail logging every use, with an alarm on decrypt bursts.

## A. AWS steps

1. **Create the key** (KMS, Customer managed keys, Create key): Symmetric, Encrypt and decrypt, single-Region, no automatic admin of ciphertext. Alias `alias/korza-kyc-prod`. Region `ap-south-1`. Turn **automatic key rotation on** (yearly; the old key material stays able to decrypt, so existing blobs keep working with no re-encryption).
2. **Key policy** (replace the default; do not leave "Enable IAM policies" for the account root unless you accept that any IAM admin can grant themselves access, see the threat note). Minimum shape, with your account id and the two principal ARNs filled in:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Sid": "KeyAdminNoUse", "Effect": "Allow",
         "Principal": { "AWS": "arn:aws:iam::<ACCOUNT_ID>:user/<kms-admin-human>" },
         "Action": ["kms:Describe*", "kms:List*", "kms:Get*", "kms:PutKeyPolicy", "kms:EnableKeyRotation",
                    "kms:DisableKey", "kms:ScheduleKeyDeletion", "kms:CancelKeyDeletion", "kms:TagResource", "kms:UntagResource"],
         "Resource": "*" },
       { "Sid": "EncryptOnly", "Effect": "Allow",
         "Principal": { "AWS": "arn:aws:iam::<ACCOUNT_ID>:user/korza-kyc-encrypt" },
         "Action": "kms:Encrypt", "Resource": "*" },
       { "Sid": "DecryptOnly", "Effect": "Allow",
         "Principal": { "AWS": "arn:aws:iam::<ACCOUNT_ID>:user/korza-kyc-decrypt" },
         "Action": "kms:Decrypt", "Resource": "*" }
     ]
   }
   ```
   The key administrator can manage the key but is **not** given Encrypt, Decrypt or ReEncrypt: an administrator cannot read ciphertext. Keep a break-glass path (a second human admin) so you cannot lock yourself out of `PutKeyPolicy`.
3. **Optional but recommended: pin the encryption context in the policy** so a stolen decrypt key cannot be used on anything but KYC blobs. Add to the `DecryptOnly` statement:
   `"Condition": { "StringEquals": { "kms:EncryptionContext:purpose": "kyc_field" } }` (and the same on `EncryptOnly`). The code always sends `{field, seller_id, purpose: "kyc_field"}`.
4. **Create the two IAM users** (no console access, programmatic access only). Attach **no other policy**. Identity policy for each (least privilege; the key policy above is the second lock):
   ```json
   { "Version": "2012-10-17",
     "Statement": [ { "Effect": "Allow", "Action": "kms:Encrypt",
                      "Resource": "arn:aws:kms:ap-south-1:<ACCOUNT_ID>:key/<KEY_ID>" } ] }
   ```
   and for the decrypt user the same with `"kms:Decrypt"`. Create one access key each. Set an IP condition only if the function egress addresses are stable (Supabase Edge egress is not guaranteed; do not guess).
5. **CloudTrail**: confirm a trail (management events include KMS data-plane events `Encrypt` and `Decrypt`) writes to an S3 bucket the application principals cannot touch, with log file validation on. Create a CloudWatch metric filter on `eventName = Decrypt` for this key and an alarm: more than the platform cap (default 20 a minute, `kyc.decrypt_max_per_minute`) in one minute, or **any** Decrypt by a principal other than `korza-kyc-decrypt`. Route the alarm to a human.
6. **Budget guard**: a billing alarm (KMS is cheap, but a loop is a signal).
7. **Note the key ARN** (not secret, but keep it out of the repo); you need it as `KYC_KMS_KEY_ID`.

## B. Supabase steps (Edge Function secrets, set in the dashboard or `supabase secrets set`; names only here)

Secrets are **project-wide**: every function in the project can read all of them. That is why the two AWS credential pairs have different names and each function reads only its own. Do not add a secret for a function you have not deployed.

| Secret name | Used by | Value |
|---|---|---|
| `APP_ENV` | all | `prod` for the production project (never `prod` on hosted dev) |
| `KYC_KMS_KEY_ID` | encrypt and decrypt functions | the KMS key ARN |
| `KYC_KMS_KEY_LABEL` | both | a short label stored beside every ciphertext, e.g. `kms-prod-1` (letters, digits, `.` `_` `-`; must start `kms-`; **no colon or slash**, the RPCs refuse them) |
| `KYC_KMS_REGION` | both | `ap-south-1` |
| `KYC_KMS_ENCRYPT_ACCESS_KEY_ID`, `KYC_KMS_ENCRYPT_SECRET_ACCESS_KEY` | `encrypt-kyc-field` | the encrypt user's access key |
| `KYC_KMS_DECRYPT_ACCESS_KEY_ID`, `KYC_KMS_DECRYPT_SECRET_ACCESS_KEY` | `razorpay-link-seller` (S4) | the decrypt user's access key |
| `INTERNAL_FUNCTION_HMAC_SECRET` (and `..._PREVIOUS` while rotating) | worker and `razorpay-link-seller` | 32 or more random characters (`openssl rand -base64 48`); the SAME value on the worker |
| `KYC_KEK_BASE64`, `KYC_KEK_ID` | **never in production** | with `APP_ENV=prod` the function refuses to start if `KYC_KEK_BASE64` exists, even empty-looking. Delete it from the production project |

Until S4 exists, do **not** set the decrypt pair or `INTERNAL_FUNCTION_HMAC_SECRET` anywhere: nothing needs them and a secret that is not set cannot leak.

## C. Rotation

- **AWS access keys**: create the second key for the user, set the new secret in Supabase, redeploy or wait for the next cold start, check CloudTrail shows the new key id, delete the old key. Every 90 days, and at once if a leak is suspected.
- **KMS key material**: automatic rotation (above) needs no action. Replacing the key itself (new key id) needs a re-encryption: choose a new label (`kms-prod-2`), run a one-off job that, for every row, calls the decrypt grant, decrypts and encrypts again under the new key, and updates `pan_enc` / `account_no_enc` and the key id together. Keep the old key enabled until the job has finished and a count of rows by key label shows none left. (That job is not built; it needs the owner's go-ahead and a run on a copy first.)
- **`INTERNAL_FUNCTION_HMAC_SECRET`**: set the new value as the secret and the old one as `..._PREVIOUS`, deploy both sides, wait 5 minutes, remove `..._PREVIOUS`.

## D. Old dev-key rows

Rows made on hosted dev with the dev KEK (version 1 blobs, key id `dev-1`) are **test data**. Production is a separate Supabase project, so they never reach it. If any ever must be kept, they cannot be read in production by design (the production function refuses v1). Re-collect the PAN and bank number from the seller instead. Do not copy a dev KEK into production to "migrate" them.

## E. Verification checklist (do this on a staging project with test data, never real KYC)

1. `APP_ENV=prod` with `KYC_KEK_BASE64` set: the function answers 500 `server_misconfigured` (and logs only the variable name).
2. `APP_ENV=prod` without the KMS secrets: 500.
3. A test PAN through `encrypt-kyc-field`: the response `key_id` is `kms-prod-1`, `enc` starts with base64 of byte `0x02`; CloudTrail shows one `Encrypt` by `korza-kyc-encrypt` with the context `{field, seller_id, purpose}` (no value).
4. Using the encrypt user's keys, a `Decrypt` call from the AWS CLI is **denied**. Using the decrypt user's keys, `Encrypt` is denied.
5. A `Decrypt` with the right user but the wrong encryption context (CLI) fails with `InvalidCiphertextException`.
6. With the admin human's credentials, `Decrypt` is denied (no admin can read ciphertext).
7. In SQL: the decrypt grant RPC runs for the service key and fails with a permission error for a normal user token. After the 21st call in a minute it answers `granted:false`, and `audit.audit_log` has `payments.kyc_decrypt_refused` and the outbox has `payments.kyc_decrypt_burst`.
8. Search the function logs, the database audit rows and the CloudTrail export for the test PAN and for the base64 of its ciphertext: no hit.
9. The CloudWatch alarm fires on a test burst and reaches a human.
10. Record who did what and when in the launch checklist; two people read `kyc-decrypt-threat-note.md` and sign it off.

## F. What is not covered here

AWS account hardening (root MFA, SCPs), who holds the break-glass admin, and Supabase dashboard access control are the owner's own security perimeter; the threat note says what a compromise of each means.
