import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));

import { consumeNotifyEventsOnce, resetRuleCache } from "./planner.js";

type Msg = { msg_id: string; read_ct: number; message: unknown };

function fake(
  msgs: Msg[],
  opts: { seen?: Set<string>; planFails?: string; rules?: string[] | "down" } = {},
) {
  const seen = opts.seen ?? new Set<string>();
  const calls: Array<[string, unknown[] | undefined]> = [];
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("pgmq.read")) return { rows: msgs };
      if (sql.includes("notify.event_rule")) {
        if (opts.rules === "down") throw new Error("db down");
        return {
          rows: (opts.rules ?? ["order.confirmed", "shipment.packed"]).map((event_type) => ({
            event_type,
          })),
        };
      }
      if (sql.includes("platform.inbox")) {
        const id = String(params?.[1]);
        if (seen.has(id)) return { rows: [] };
        seen.add(id);
        return { rows: [{ event_id: id }] };
      }
      if (sql.includes("notify.plan_event")) {
        if (opts.planFails) throw new Error(opts.planFails);
        return { rows: [{ n: 2 }] };
      }
      return { rows: [] };
    }),
  };
  return { pool: { connect: async () => client }, calls };
}
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const ev = (type: string, id: string) => ({
  event_id: id,
  event_type: type,
  aggregate_id: "a1",
  payload: { order_id: "o1" },
});
const count = (calls: Array<[string, unknown[] | undefined]>, needle: string) =>
  calls.filter(([s]) => s.includes(needle)).length;

describe("notify planner", () => {
  beforeEach(() => resetRuleCache());

  it("plans an event that has a rule and archives it in the same transaction", async () => {
    const f = fake([{ msg_id: "1", read_ct: 1, message: ev("order.confirmed", "10") }]);
    expect(await consumeNotifyEventsOnce(f.pool, log())).toBe(1);
    expect(count(f.calls, "notify.plan_event")).toBe(1);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
    expect(f.calls.map(([s]) => s).filter((s) => s === "begin" || s === "commit")).toEqual([
      "begin",
      "commit",
    ]);
  });
  it("archives an event type with no rule without opening a transaction or calling the database planner", async () => {
    const f = fake([{ msg_id: "1", read_ct: 1, message: ev("cms.home_changed", "11") }]);
    await consumeNotifyEventsOnce(f.pool, log());
    expect(count(f.calls, "notify.plan_event")).toBe(0);
    expect(count(f.calls, "begin")).toBe(0);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
  });
  it("skips a duplicate event (already in the inbox)", async () => {
    const f = fake([{ msg_id: "1", read_ct: 1, message: ev("order.confirmed", "12") }], {
      seen: new Set(["12"]),
    });
    await consumeNotifyEventsOnce(f.pool, log());
    expect(count(f.calls, "notify.plan_event")).toBe(0);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
  });
  it("sends a malformed message straight to the DLQ", async () => {
    const f = fake([{ msg_id: "1", read_ct: 1, message: { nope: true } }]);
    await consumeNotifyEventsOnce(f.pool, log());
    expect(f.calls.some(([s, p]) => s.includes("pgmq.send") && p?.[0] === "notify_dlq")).toBe(true);
  });
  it("rolls back and leaves the message for a retry when planning fails, then dead-letters it after too many reads", async () => {
    const m1 = fake([{ msg_id: "1", read_ct: 2, message: ev("shipment.packed", "13") }], {
      planFails: "db down",
    });
    await consumeNotifyEventsOnce(m1.pool, log());
    expect(count(m1.calls, "rollback")).toBe(1);
    expect(count(m1.calls, "pgmq.archive")).toBe(0);
    expect(count(m1.calls, "pgmq.send")).toBe(0);
    const m2 = fake([{ msg_id: "1", read_ct: 6, message: ev("shipment.packed", "13") }], {
      planFails: "db down",
    });
    await consumeNotifyEventsOnce(m2.pool, log());
    expect(count(m2.calls, "pgmq.send")).toBe(1);
  });
  it("dead-letters a poison event (invalid_input) at once instead of retrying it five times", async () => {
    const f = fake([{ msg_id: "1", read_ct: 1, message: ev("order.confirmed", "14") }], {
      planFails: "invalid_input",
    });
    await consumeNotifyEventsOnce(f.pool, log());
    expect(count(f.calls, "pgmq.send")).toBe(1);
  });
  it("fails open when the rule lookup is down: every event still goes to the database planner", async () => {
    const f = fake([{ msg_id: "1", read_ct: 1, message: ev("cms.home_changed", "15") }], {
      rules: "down",
    });
    await consumeNotifyEventsOnce(f.pool, log());
    expect(count(f.calls, "notify.plan_event")).toBe(1);
  });
  it("never logs the payload", async () => {
    const f = fake([
      {
        msg_id: "1",
        read_ct: 1,
        message: {
          ...ev("order.confirmed", "16"),
          payload: { order_id: "o1", phone: "+919999900001" },
        },
      },
    ]);
    const l = log();
    await consumeNotifyEventsOnce(f.pool, l);
    expect(JSON.stringify(l.info.mock.calls)).not.toContain("9999900001");
  });
});
