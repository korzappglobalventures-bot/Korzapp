// The handlers of the single payments poller (poller.ts). One per object kind; transfers (slice S5) add one more here, nothing else.
import type { PaymentProvider } from "../adapters/provider.js";
import { pollOpenIntents } from "../jobs/poll-open-intents.js";
import { observePass, releasePass } from "../transfers/transfers.js";
import type { Db, PoolLike } from "../types.js";
import type { PollerHandler } from "./poller.js";
import { reconPass } from "./recon.js";
import { linkedAccountsHandler, type LinkedPollConfig } from "./linked-accounts.js";

export interface PollerConfig {
  /** Razorpay and any other REAL provider; the mock's dev rows are skipped by the intent poll */
  providers: ReadonlyMap<string, PaymentProvider>;
  intentIntervalSeconds: number;
  reconIntervalSeconds: number;
  /** Route transfers: observation and release (S5). Defaults to 300 seconds. */
  transferIntervalSeconds?: number;
  paceMs: number;
  /** Linked-account status poll (S4). Omit when no Razorpay key pair is configured. */
  linkedAccounts?: LinkedPollConfig;
}

/** A pool whose one connection is the leased one: pollOpenIntents opens and releases through it. */
function singleConnectionPool(db: Db): PoolLike {
  return {
    connect: async () => ({
      query: (sql: string, params?: unknown[]) => db.query(sql, params),
      release: () => undefined,
    }),
  };
}

export function buildHandlers(cfg: PollerConfig): PollerHandler[] {
  const out: PollerHandler[] = [];
  // the mock provider has nothing to poll or reconcile: only real providers get handlers
  const real = new Map([...cfg.providers].filter(([name]) => name !== "mock"));
  // The refund executor keeps its own 5 second loop (startRefundExecutor): it was built and tested in S3 and moving it under a database lease would add
  // two lease round trips to every pass for no gain. Transfers (S5) add a handler here.
  if (real.size > 0) {
    out.push({
      name: "intents",
      intervalSeconds: cfg.intentIntervalSeconds,
      leaseSeconds: 300,
      async run(ctx) {
        // "debited, no webhook" (05 s29): intents still open after 5 minutes, at most 100 per pass, paced
        const s = await pollOpenIntents(real, 5, {
          limit: 100,
          pool: singleConnectionPool(ctx.db),
          log: ctx.log,
          skipUnknownProviders: true,
          paceMs: cfg.paceMs,
        });
        if (s.errors > 0) throw new Error("IntentPollErrors");
      },
    });
  }
  const razorpay = real.get("razorpay");
  if (razorpay?.transfers) {
    const every = cfg.transferIntervalSeconds ?? 300;
    // observation first (it learns provider ids, mirrors reversals, applies the converse guard, resumes open reversals and restores), then the release.
    // The release is gated in the database (api.transfer_release_begin) by the approved config row, the kill switch, the payout mode and every blocker.
    out.push({
      name: "transfers",
      intervalSeconds: every,
      leaseSeconds: 600,
      async run(ctx) {
        const o = await observePass({ db: ctx.db, provider: razorpay, log: ctx.log });
        if (o.errors > 0) throw new Error("TransferObserveErrors");
      },
    });
    out.push({
      name: "transfer_release",
      intervalSeconds: every,
      leaseSeconds: 600,
      async run(ctx) {
        const s = await releasePass({ db: ctx.db, provider: razorpay, log: ctx.log });
        if (s.errors > 0) throw new Error("TransferReleaseErrors");
      },
    });
  }
  if (razorpay?.fetchReconPage) {
    out.push({
      name: "recon_razorpay",
      intervalSeconds: cfg.reconIntervalSeconds,
      leaseSeconds: 900,
      async run(ctx) {
        await reconPass({
          db: ctx.db,
          provider: razorpay,
          providerName: "razorpay",
          log: ctx.log,
          paceMs: cfg.paceMs,
        });
      },
    });
  }
  if (cfg.linkedAccounts) out.push(linkedAccountsHandler(cfg.linkedAccounts));
  return out;
}
