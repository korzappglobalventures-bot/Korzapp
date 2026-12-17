// Poller handler "linked_accounts" (RAZORPAY-PLAN S4, DBSCHEMA C-197): the safety net under the webhooks. It asks the provider for the activation status of
// the accounts the database lists (api.linked_account_poll_candidates: accounts with ids that were not polled for payments.linked_account.poll_minutes) and
// hands each answer to api.linked_account_apply_event with source "poll". It only READS from Razorpay, so a repeat is always safe.
// Webhooks that arrived before our ids were stored are recorded as unknown_account evidence; this poll repairs them. Idle when the database lists nothing
// (feature off, no accounts). Nothing secret is logged: failures are named by a short class.
import type { RazorpayLinkedAccounts } from "../adapters/razorpay-linked.js";
import type { PollerHandler } from "./poller.js";

export interface LinkedPollConfig {
  linked: Pick<RazorpayLinkedAccounts, "fetchProductStatus">;
  intervalSeconds: number;
  paceMs: number;
}

interface Candidate {
  seller_id: string;
  pa_account_id: string;
  pa_product_id: string | null;
}

export function linkedAccountsHandler(cfg: LinkedPollConfig): PollerHandler {
  return {
    name: "linked_accounts",
    intervalSeconds: cfg.intervalSeconds,
    leaseSeconds: 300,
    async run(ctx) {
      const r = await ctx.db.query(`select api.linked_account_poll_candidates($1::int) as r`, [25]);
      const list: Candidate[] = Array.isArray(r.rows[0]?.r) ? (r.rows[0].r as Candidate[]) : [];
      let errors = 0;
      for (const [i, c] of list.entries()) {
        if (i > 0 && cfg.paceMs > 0) await new Promise((res) => setTimeout(res, cfg.paceMs));
        if (!c.pa_product_id) {
          // an account without a product yet is still being created by razorpay-link-seller; nothing to read
          await ctx.db.query(`select api.linked_account_polled($1::uuid)`, [c.seller_id]);
          continue;
        }
        try {
          const s = await cfg.linked.fetchProductStatus(c.pa_account_id, c.pa_product_id);
          if (s.state !== null) {
            const now = new Date();
            await ctx.db.query(
              `select api.linked_account_apply_event('razorpay', $1, 'poll', $2, $3, $4::timestamptz, $5::jsonb, 'poll') as r`,
              [
                `poll:${c.seller_id}:${now.toISOString().slice(0, 16)}`,
                c.pa_account_id,
                s.state,
                now.toISOString(),
                s.state === "needs_clarification" ? JSON.stringify(s.requirements) : null,
              ],
            );
          }
          await ctx.db.query(`select api.linked_account_polled($1::uuid)`, [c.seller_id]);
        } catch {
          errors += 1;
          ctx.log.warn(
            { class: "poll_failed" },
            "linked accounts poll: one account could not be read",
          );
        }
      }
      if (errors > 0) throw new Error("LinkedPollErrors");
    },
  };
}
