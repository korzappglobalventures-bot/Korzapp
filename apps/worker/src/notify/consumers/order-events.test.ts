import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));

import { consumeOrderEventsOnce, startOrderEventsConsumer } from "./order-events.js";
import { getPool } from "../../core/db.js";

type Msg = { msg_id: string; read_ct: number; message: unknown };

function fake(msgs: Msg[], seen = new Set<string>(), failInsert = false) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("pgmq.read")) return { rows: msgs };
      if (sql.includes("platform.inbox")) {
        if (failInsert) throw new Error("db down");
        const id = String(params?.[1]);
        if (seen.has(id)) return { rows: [] };
        seen.add(id);
        return { rows: [{ event_id: id }] };
      }
      return { rows: [] };
    }),
  };
  return { pool: { connect: async () => client }, calls, client };
}
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const ev = (type: string, id: string) => ({
  event_id: id,
  event_type: type,
  aggregate_seq: "3",
  payload: { order_id: "o1", order_no: "KZ-1", seller_ids: ["s1", "s2"], phone: "999" },
});
const archived = (calls: Array<[string, unknown[] | undefined]>) =>
  calls.filter(([s]) => s.includes("pgmq.archive")).length;

describe("order events notification stub", () => {
  beforeEach(() => vi.clearAllMocks());

  it("logs one line per event for both types, without personal data, and archives", async () => {
    const f = fake([
      { msg_id: "1", read_ct: 1, message: ev("order.placed", "10") },
      { msg_id: "2", read_ct: 1, message: ev("order.confirmed", "11") },
    ]);
    const l = log();
    expect(await consumeOrderEventsOnce(f.pool, l)).toBe(2);
    const stub = l.info.mock.calls.filter(([, m]) => m === "notification stub: would notify");
    expect(stub).toHaveLength(2);
    expect(stub[0]![0]).toMatchObject({
      event_type: "order.placed",
      order_id: "o1",
      order_no: "KZ-1",
      aggregate_seq: "3",
      seller_count: 2,
    });
    expect(JSON.stringify(stub)).not.toContain("999");
    expect(archived(f.calls)).toBe(2);
  });

  it("skips duplicates but still archives", async () => {
    const f = fake(
      [{ msg_id: "1", read_ct: 2, message: ev("order.placed", "10") }],
      new Set(["10"]),
    );
    const l = log();
    await consumeOrderEventsOnce(f.pool, l);
    expect(l.info.mock.calls.some(([, m]) => m === "notification stub: would notify")).toBe(false);
    expect(archived(f.calls)).toBe(1);
  });

  it("ignores unknown types (archive, no inbox)", async () => {
    const f = fake([{ msg_id: "1", read_ct: 1, message: ev("seller.approved", "9") }]);
    await consumeOrderEventsOnce(f.pool, log());
    expect(f.calls.some(([s]) => s.includes("platform.inbox"))).toBe(false);
    expect(archived(f.calls)).toBe(1);
  });

  it("malformed payload goes to the DLQ and does not stop the batch", async () => {
    const f = fake([
      { msg_id: "1", read_ct: 1, message: { event_type: "order.placed", event_id: "x" } },
      { msg_id: "2", read_ct: 1, message: ev("order.placed", "12") },
    ]);
    const l = log();
    await consumeOrderEventsOnce(f.pool, l);
    expect(f.calls.some(([s, p]) => s.includes("pgmq.send") && p?.[0] === "notify_dlq")).toBe(true);
    expect(l.warn).toHaveBeenCalled();
    expect(l.info.mock.calls.some(([, m]) => m === "notification stub: would notify")).toBe(true);
  });

  it("handler error leaves the message for redelivery, DLQ after too many reads", async () => {
    const retry = fake(
      [{ msg_id: "1", read_ct: 1, message: ev("order.placed", "10") }],
      new Set(),
      true,
    );
    await consumeOrderEventsOnce(retry.pool, log());
    expect(archived(retry.calls)).toBe(0);
    expect(retry.calls.some(([s]) => s === "rollback")).toBe(true);

    const dead = fake(
      [{ msg_id: "1", read_ct: 6, message: ev("order.placed", "10") }],
      new Set(),
      true,
    );
    await consumeOrderEventsOnce(dead.pool, log());
    expect(dead.calls.some(([s, p]) => s.includes("pgmq.send") && p?.[0] === "notify_dlq")).toBe(
      true,
    );
    expect(archived(dead.calls)).toBe(1);
  });

  it("stops polling after stop()", async () => {
    vi.useFakeTimers();
    const f = fake([]);
    vi.mocked(getPool).mockReturnValue(f.pool as never);
    const stop = startOrderEventsConsumer(100);
    await vi.advanceTimersByTimeAsync(350);
    const reads = f.client.query.mock.calls.length;
    expect(reads).toBeGreaterThan(1);
    stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.client.query.mock.calls.length).toBe(reads);
    vi.useRealTimers();
  });
});
