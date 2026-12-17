// Tracking by polling (docs/HYPERLOCAL-PLAN.md H2), for partners that limit or lack webhooks and as the safety net for a missed webhook.
//   real partners: claim the bookings whose turn it is (logistics.bookings_to_poll honours hyperlocal.poll_interval_seconds, so one call per minute per order for
//                  Porter [V]), ask the partner, apply the events through the same function the webhook uses.
//   the mock:      the SIMULATOR. It does not call the database's apply function directly. It signs each due event as the mock partner would and sends it through the
//                  webhook path: in-process into the same consumer code (default), or as an HTTP POST to the hyperlocal-webhook Edge Function when
//                  MOCK_HYPERLOCAL_WEBHOOK_URL is set. So verification, parsing, dedupe and the shipment walk are exercised exactly as with a real partner.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { MockHyperlocalProvider } from "../adapters/mock-provider.js";
import { applyWebhookBody } from "../consumers/webhooks.js";
import type { HyperlocalRegistry } from "../registry.js";
import { APPLY_EVENT_SQL } from "../consumers/apply-sql.js";
import type { Db, Log, PoolLike } from "../types.js";

const LOCK_KEY = 72002;

export interface PollSummary {
  polled: number;
  applied: number;
  errors: number;
}

interface Claimed {
  booking_id: string;
  external_id: string;
  status: string;
  provider: string;
  booked_at: string;
  drop_pincode: string | null;
}

/** The forward bookings whose turn it is, and the rider pickups of returns (migration 0194): both are tracked the same way. */
async function claimBoth(db: Db, provider: string, minAge: number | null): Promise<Claimed[]> {
  const fwd = (
    await db.query(`select logistics.bookings_to_poll(20, $1, $2) as r`, [provider, minAge])
  ).rows[0]?.r as Claimed[] | undefined;
  const ret = (
    await db.query(`select logistics.return_pickups_to_poll(20, $1, $2) as r`, [provider, minAge])
  ).rows[0]?.r as Claimed[] | undefined;
  return [...(fwd ?? []), ...(ret ?? [])];
}

async function applyDirect(
  db: Db,
  provider: string,
  ev: {
    eventKey: string;
    externalId: string;
    status: string;
    occurredAt: Date;
    extra: object;
    redacted: object;
  },
): Promise<string> {
  const r = await db.query(APPLY_EVENT_SQL, [
    provider,
    ev.eventKey,
    ev.externalId,
    ev.status,
    ev.occurredAt.toISOString(),
    JSON.stringify(ev.extra),
    JSON.stringify(ev.redacted),
  ]);
  return (r.rows[0]?.r as { result?: string } | undefined)?.result ?? "unknown";
}

export async function runPollPass(
  providers: HyperlocalRegistry,
  opts: {
    pool?: PoolLike;
    log?: Log;
    now?: Date;
    mockWebhookUrl?: string;
    fetchFn?: typeof fetch;
  } = {},
): Promise<PollSummary | null> {
  const pool = opts.pool ?? (getPool() as unknown as PoolLike);
  const log = opts.log ?? logger;
  const now = opts.now ?? new Date();
  const sum: PollSummary = { polled: 0, applied: 0, errors: 0 };
  const client = await pool.connect();
  try {
    const got = await client.query(`select pg_try_advisory_lock($1) as ok`, [LOCK_KEY]);
    if (!got.rows[0]?.ok) return null;
    try {
      // the mock simulator: short interval (2 s), events go through the signed webhook path
      const mock = providers.get("mock");
      if (mock instanceof MockHyperlocalProvider) {
        const claimed = await claimBoth(client, "mock", 2);
        for (const c of claimed ?? []) {
          sum.polled += 1;
          try {
            const events = await mock.track(
              {
                externalId: c.external_id,
                bookedAt: new Date(c.booked_at),
                dropPincode: c.drop_pincode,
              },
              now,
            );
            for (const e of events) {
              const { rawBody, headers } = mock.signEvent(e);
              if (opts.mockWebhookUrl) {
                const f = opts.fetchFn ?? fetch;
                const res = await f(opts.mockWebhookUrl, {
                  method: "POST",
                  headers: { ...headers, "x-provider": "mock" },
                  body: rawBody,
                });
                if (!res.ok) throw new Error(`webhook answered ${res.status}`);
              } else {
                await client.query("begin");
                try {
                  const out = await applyWebhookBody(client, providers, "mock", rawBody, headers);
                  await client.query("commit");
                  if (out.kind === "applied")
                    sum.applied += out.results.filter((r) => r === "applied").length;
                } catch (err) {
                  await client.query("rollback").catch(() => undefined);
                  throw err;
                }
              }
            }
          } catch (err) {
            sum.errors += 1;
            log.error(
              { err, booking_id: c.booking_id },
              "hyperlocal simulator: event delivery failed",
            );
          }
        }
      }
      // real partners: ask them
      for (const name of ["porter", "shadowfax"]) {
        const p = providers.get(name);
        if (!p) continue;
        const claimed = await claimBoth(
          client,
          name,
          p.capabilities.minTrackIntervalSeconds || null,
        );
        for (const c of claimed ?? []) {
          sum.polled += 1;
          try {
            const events = await p.track(
              {
                externalId: c.external_id,
                bookedAt: new Date(c.booked_at),
                dropPincode: c.drop_pincode,
              },
              now,
            );
            for (const e of events)
              if ((await applyDirect(client, name, e)) === "applied") sum.applied += 1;
          } catch (err) {
            sum.errors += 1;
            log.error({ err, booking_id: c.booking_id, provider: name }, "hyperlocal: poll failed");
          }
        }
      }
    } finally {
      await client.query(`select pg_advisory_unlock($1)`, [LOCK_KEY]).catch(() => undefined);
    }
    return sum;
  } finally {
    client.release();
  }
}

export function startPollJob(
  providers: HyperlocalRegistry,
  intervalMs = 5000,
  mockWebhookUrl?: string,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    try {
      await runPollPass(providers, mockWebhookUrl ? { mockWebhookUrl } : {});
    } catch (err) {
      logger.error({ err }, "hyperlocal poll job: pass failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
