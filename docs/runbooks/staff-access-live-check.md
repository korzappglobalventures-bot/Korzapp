# Runbook: live check of staff access management (migration 0112, DBSCHEMA C-116 and C-119)

**Status: written, NOT run.** Nothing in this file has been done on hosted dev or on production. pgTAP and component tests cover the rules in rolled-back transactions; this runbook is the first run with real people and a real authenticator.

> **Do not run this on production without two real people and a written note of who approved.** Production needs at least two real, named `super_admin` people (each with an email, PHASES §15 #45 and CLIENT-DECISIONS A 7) plus the person being given access. Before you start, write down who approves what, in the log at the end of this file. If you cannot name the people, stop.

## Who does what

The two-person rules mean **three people** are needed to run the whole path, not two:

| Role in this run | Who | Must already have |
|---|---|---|
| **A1** (requester) | an existing `super_admin` | phone login, an authenticator (TOTP) enrolled, signed in at aal2 |
| **A2** (approver) | a **different** existing `super_admin` | the same |
| **B** (the new staff member) | the person who is to receive a role | a phone number that can receive the login code (real SMS waits on DLT and MSG91; until then the sandbox provider is the only way, so this run is only possible where the sandbox sends codes: dev or a staging environment) |

Why A2: every grant and every restore needs a second person. The requester (A1) can never approve their own request and nobody can approve a request about themselves, so B cannot approve either. With only one `super_admin` the first grant cannot be approved, by design (PHASES §15 #45).

B must have **signed in once before** (phone OTP) so an account exists. The desk never creates accounts.

Pick the role for B **only from a role the owner has confirmed** for this person (the matrix is a draft until PHASES §15 #45 is answered). For a dry run use the least powerful role the owner names and remove it at the end (step 9). Write the role here: `__________`.

## Steps, in this order

For each step: do it, look at what the list says, write the result in the log. Use a private window for each person, never one browser for two people.

1. **A1 opens Admin users** (admin app, `/admin-users`). Check: the Staff tab lists A1 and A2 as Active with two-step sign-in "Set up". The Role and permission matrix tab shows the draft banner.
2. **A1 requests access for B.** Staff tab, "Request access". Enter B's phone number (exactly, any common format), the role and a reason. Check before sending: the screen shows the **invite expiry (3 days)** and the warning that **nobody is notified**, so A1 must tell B out of band (call or message) once it is approved. Send.
   - Look at: Pending approvals tab shows the request as **Waiting**, with B's name or "Name not set" and the last four digits of B's phone only. The Staff tab shows "Request waiting" on B.
   - Failure to write down: any error key on screen (`not_found`, `rate_limited`, `already_holds`, ...).
3. **A1 tries to approve it.** The approve action must be refused (`maker_checker`: a different person must decide). Write down that it was refused.
4. **A2 approves it** (Pending approvals tab, Approve, with a reason). Look at: the request becomes **Approved**; B appears on the Staff tab as **Invited**, holding nothing yet. Write down the time (the invitation lapses 3 days later).
5. **A1 or A2 tells B**, out of band, that the invitation exists. Write down how and when.
6. **B signs in** to the admin app with the phone OTP. Expected: B is not let in as an ordinary user; the gate finds the invitation and sends B to two-step sign-in. B enrols the authenticator (scan, enter the code), then verifies. Expected: B reaches the admin app **only if the role holds an entry permission** (a role with no entry permission lands on the no-access page; that is intended). Look at: B is **Active** on the Staff tab and "Two-step sign-in: Set up". B opens one screen the role should allow and one it should not (the second must refuse).
   - Failure to write down: where B ended up after each step (login, enrol, verify, no-access), the exact words on screen, and whether it happened before or after the 3-day expiry.
7. **A1 suspends B** (Staff tab, open B, Suspend, with a reason). This one needs no second person. Look at: B shows **Suspended**; **B's next click in the app is refused** with the same browser still open, no sign-out needed (this is the "no session revocation needed" fact, PHASES §15 #46). Write down how many seconds it took and which screen refused.
8. **Restore needs a second person.** A1 requests Restore for B; A2 approves it. Look at: B is **Active** again and the next click works. Then A1 tries to approve their own restore request: refused.
9. **A1 removes B** (Remove, with a reason). Look at: B shows **Removed**, and B's next call is refused. Try to give B the same role again: a new request is allowed (a removed membership does not block a new grant).
10. **Check the audit trail.** Open the audit log screen (`/audit`, needs `audit.view`). For each step above there is a row with the action `identity.staff.*`, the actor, the target and the reason. Phone numbers appear masked. Write down any step with no row.
11. **Confirm what is NOT there:** no email or SMS reached B from the system; B's phone number never appeared in full on any screen.

## What to write down if something fails

Do not retry in a loop. Stop at the first failure and write, in the log below:

- the step number and the time (with the time zone);
- who was signed in (A1, A2 or B) and at which two-step level (the app shows it on the MFA pages);
- the exact text on screen, including any error key in the message;
- what the Staff and Pending approvals tabs showed before and after;
- the request id and membership id if the screen shows them (the detail dialog does);
- do **not** paste phone numbers, codes, authenticator secrets or screenshots that show them.

Then ask the developer to look at `identity.staff_access_request`, `identity.staff_membership` and `audit.audit_log` (read only) for those ids.

## After the run

Remove any role that was only given for the dry run (step 9 does it for B). Do not leave an invited or active membership for a person who should not hold it. If the run was on a shared dev database, tell the developer so the test people can be cleaned up by hand.

## Log (fill in; keep with the written note of who approved)

| Field | Value |
|---|---|
| Environment | |
| Date and time (with zone) | |
| A1 (name, role) | |
| A2 (name, role) | |
| B (name, role given) | |
| Who approved the run, and how it was recorded | |
| Steps 1 to 11: pass or fail, and notes | |
