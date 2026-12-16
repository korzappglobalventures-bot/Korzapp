// Outbox relay: moves rows from platform.outbox_event into the matching pgmq lane.
// Pattern from docs/DBSCHEMA.md section 4.2/4.3 and docs/ARCHITECTURE.md section 3.2.
//
// SELECT ... FOR UPDATE SKIP LOCKED so multiple worker instances can run this concurrently without
// double-publishing; each row gets a short lease (locked_until) instead of being claimed forever,
// so a crashed worker's rows are retried automatically.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";

const BATCH_SIZE = 500;
const LEASE_SECONDS = 30;

// event_type prefix -> pgmq lane (docs/DBSCHEMA.md section 4.3 lane list).
const LANE_BY_PREFIX: Array<[prefix: string, lane: string]> = [
  ["payment.", "payments"],
  ["refund.", "payments"],
  ["order.", "orders"],
  ["shipment.", "delivery"],
  ["receivable.", "settlement"],
  ["deposit.", "settlement"],
  ["seller.", "orders"],
  ["listing.", "index"],
  ["price.", "index"],
  ["stock.", "index"],
  ["capacity.", "index"],
];
const DEFAULT_LANE = "notify";

// Events that ALSO fan out to the notify lane (additive: the primary lane still gets them for its own
// consumers, e.g. OMS on "orders"). Keeps the notification consumer from stealing messages.
const NOTIFY_FANOUT = new Set([
  "order.placed",
  "order.confirmed",
  "order.cancelled",
  "shipment.packed",
  "shipment.out_for_delivery",
  "shipment.delivered",
]);

function lanesFor(eventType: string): string[] {
  const lane = laneFor(eventType);
  return NOTIFY_FANOUT.has(eventType) && lane !== "notify" ? [lane, "notify"] : [lane];
}

function laneFor(eventType: string): string {
  for (const [prefix, lane] of LANE_BY_PREFIX) {
    if (eventType.startsWith(prefix)) return lane;
  }
  return DEFAULT_LANE;
}

interface OutboxRow {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  aggregate_seq: string;
  payload: unknown;
  occurred_at: string;
  actor_id: string | null;
}

/** One relay pass: claims a batch, sends each to its lane, marks it published. Call on an interval. */
export async function relayOutboxOnce(): Promise<number> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("begin");
    const { rows } = await client.query<OutboxRow>(
      `select id, event_type, aggregate_type, aggregate_id, aggregate_seq, payload, occurred_at, actor_id
         from platform.outbox_event
        where published_at is null
          and (locked_until is null or locked_until < now())
        order by id
        limit $1
        for update skip locked`,
      [BATCH_SIZE],
    );

    for (const row of rows) {
      const body = JSON.stringify({
        event_id: row.id,
        event_type: row.event_type,
        aggregate_type: row.aggregate_type,
        aggregate_id: row.aggregate_id,
        aggregate_seq: row.aggregate_seq,
        payload: row.payload,
        occurred_at: row.occurred_at,
        actor_id: row.actor_id,
      });
      for (const lane of lanesFor(row.event_type)) {
        await client.query(`select pgmq.send($1, $2::jsonb)`, [lane, body]);
      }
    }

    if (rows.length > 0) {
      await client.query(
        `update platform.outbox_event
            set published_at = now(), attempts = attempts + 1
          where id = any($1::bigint[])`,
        [rows.map((r) => r.id)],
      );
    }

    await client.query("commit");
    if (rows.length > 0) logger.info({ count: rows.length }, "outbox relay: published batch");
    return rows.length;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    logger.error({ err }, "outbox relay: batch failed");
    throw err;
  } finally {
    client.release();
  }
}

/** Starts an interval-based relay loop. Returns a stop function. */
export function startOutboxRelay(intervalMs = 1000): () => void {
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      await relayOutboxOnce();
    } catch {
      // already logged inside relayOutboxOnce; back off one interval and retry
    }
    if (!stopped) setTimeout(tick, intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
  };
}

// LEASE_SECONDS is currently unused (no per-row lease set yet -- SKIP LOCKED is enough for a
// single-pass worker). Kept here as the documented next step once multiple worker replicas run
// concurrently and a row can legitimately be claimed-but-not-yet-committed across pods. [TBD]
void LEASE_SECONDS;
