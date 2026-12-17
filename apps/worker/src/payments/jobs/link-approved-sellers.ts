// Worker job link-approved-sellers (docs/RAZORPAY-PLAN.md S4, DBSCHEMA C-197). Claims leased sellers from the database (api.linked_account_claim) and asks the
// Edge Function razorpay-link-seller to run each one. The worker never touches a PAN, a bank number or the provider: it only carries a seller id.
//
// Fails closed and idles by itself: api.linked_account_claim returns nothing unless the approved config rows say provider razorpay and
// payments.linked_account.enabled, so a started worker with no approval does nothing. Without SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and
// INTERNAL_FUNCTION_HMAC_SECRET the job does not start.
//
// The call is signed (adapters/internal-auth.ts, purpose "razorpay-link-seller", valid 60 s, bound to the exact body) on top of the service-role bearer.
// A failed or lost call is never repeated inside the pass: the lease expires and the next claim resumes from the database state (the function's own
// intent rows decide what is safe to do again). Nothing secret is logged: a failure is named by a short class only.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { INTERNAL_AUTH_HEADER, signInternalToken } from "../adapters/internal-auth.js";
import type { Log, PoolLike } from "../types.js";

export const LINK_PURPOSE = "razorpay-link-seller";
const CLAIM_LIMIT = 5;
const LEASE_SECONDS = 300;
const CALL_TIMEOUT_MS = 90_000;

export interface LinkJobDeps {
  supabaseUrl: string;
  serviceKey: string;
  internalSecret: string;
  fetch?: typeof fetch;
  pool?: PoolLike;
  log?: Log;
  now?: () => Date;
  /** Pause between two sellers (a pacing guard). Default 200 ms. */
  paceMs?: number;
  owner?: string;
}

export interface LinkSummary {
  claimed: number;
  ran: number;
  transientErrors: number;
  /** Outcomes the function reported, counted by name (done, stopped, not_eligible, retry_later). */
  outcomes: Record<string, number>;
}

export async function runLinkPass(deps: LinkJobDeps): Promise<LinkSummary> {
  const log = deps.log ?? logger;
  const doFetch = deps.fetch ?? fetch;
  const pool = deps.pool ?? (getPool() as unknown as PoolLike);
  const owner = deps.owner ?? `worker:link-approved-sellers:${process.pid}`;
  const sum: LinkSummary = { claimed: 0, ran: 0, transientErrors: 0, outcomes: {} };

  const client = await pool.connect();
  let claimed: { seller_id: string }[] = [];
  try {
    const r = await client.query(`select api.linked_account_claim($1, $2, $3) as r`, [
      CLAIM_LIMIT,
      owner,
      LEASE_SECONDS,
    ]);
    claimed = Array.isArray(r.rows[0]?.r) ? (r.rows[0].r as { seller_id: string }[]) : [];
  } finally {
    client.release();
  }
  sum.claimed = claimed.length;

  for (const [i, c] of claimed.entries()) {
    if (i > 0 && (deps.paceMs ?? 200) > 0)
      await new Promise((r) => setTimeout(r, deps.paceMs ?? 200));
    const body = JSON.stringify({
      seller_id: c.seller_id,
      request_id: `link-${c.seller_id.slice(0, 8)}-${(deps.now?.() ?? new Date()).getTime().toString(36)}`,
    });
    let token: string;
    try {
      token = await signInternalToken({
        secret: deps.internalSecret,
        purpose: LINK_PURPOSE,
        body,
        ...(deps.now ? { now: deps.now() } : {}),
      });
    } catch {
      log.error({ class: "sign_failed" }, "link-approved-sellers: cannot sign the internal token");
      sum.transientErrors += 1;
      continue;
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), CALL_TIMEOUT_MS);
    try {
      const res = await doFetch(
        `${deps.supabaseUrl.replace(/\/+$/, "")}/functions/v1/razorpay-link-seller`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${deps.serviceKey}`,
            apikey: deps.serviceKey,
            "content-type": "application/json",
            [INTERNAL_AUTH_HEADER]: token,
          },
          body,
          signal: ctl.signal,
        },
      );
      if (!res.ok) {
        // 401 = a secret mismatch, 5xx = the run stopped half way: the lease expires and the next pass resumes
        log.warn(
          { status: res.status },
          "link-approved-sellers: the function did not accept the run",
        );
        sum.transientErrors += 1;
        continue;
      }
      const answer = (await res.json().catch(() => null)) as { outcome?: unknown } | null;
      const outcome = typeof answer?.outcome === "string" ? answer.outcome.slice(0, 24) : "unknown";
      sum.outcomes[outcome] = (sum.outcomes[outcome] ?? 0) + 1;
      sum.ran += 1;
    } catch {
      log.warn({ class: "call_failed" }, "link-approved-sellers: the call to the function failed");
      sum.transientErrors += 1;
    } finally {
      clearTimeout(timer);
    }
  }
  if (sum.claimed > 0) log.info({ ...sum }, "link-approved-sellers: pass finished");
  return sum;
}

export function startLinkJob(deps: LinkJobDeps, intervalMs = 30_000): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    try {
      await runLinkPass(deps);
    } catch (err) {
      logger.error(
        { class: err instanceof Error ? err.name : "unknown" },
        "link-approved-sellers: pass failed",
      );
    }
    if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
