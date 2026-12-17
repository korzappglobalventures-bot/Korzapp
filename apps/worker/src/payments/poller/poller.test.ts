import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));

import { resetPollerFailures, runHandlerOnce, type PollerHandler } from "./poller.js";

const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function fake(acquired: boolean) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("poller_acquire")) return { rows: [{ ok: acquired }] };
      return { rows: [{ ok: true }] };
    }),
  };
  return { pool: { connect: async () => client }, calls, client };
}

const handler = (run: PollerHandler["run"]): PollerHandler => ({
  name: "recon_test",
  intervalSeconds: 120,
  leaseSeconds: 300,
  run,
});

describe("runHandlerOnce", () => {
  beforeEach(() => resetPollerFailures());

  it("skips without running when the lease is held elsewhere", async () => {
    const f = fake(false);
    const run = vi.fn();
    expect(await runHandlerOnce({ pool: f.pool, holder: "w1", log: log() }, handler(run))).toBe(
      "skipped",
    );
    expect(run).not.toHaveBeenCalled();
    expect(f.calls).toHaveLength(1);
    expect(f.client.release).toHaveBeenCalledTimes(1);
  });

  it("runs, then completes ok with the interval as the next delay", async () => {
    const f = fake(true);
    const run = vi.fn(async () => undefined);
    expect(await runHandlerOnce({ pool: f.pool, holder: "w1", log: log() }, handler(run))).toBe(
      "ok",
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(f.calls[1]?.[1]).toEqual(["recon_test", "w1", 120]);
    expect(f.client.release).toHaveBeenCalledTimes(1);
  });

  it("a failure is recorded with a class and a growing backoff, and never repeated inside the pass", async () => {
    const f = fake(true);
    const run = vi.fn(async () => {
      throw new Error("boom with detail");
    });
    const l = log();
    const deps = { pool: f.pool, holder: "w1", log: l, rand: () => 1 };
    expect(await runHandlerOnce(deps, handler(run))).toBe("failed");
    expect(await runHandlerOnce(deps, handler(run))).toBe("failed");
    expect(run).toHaveBeenCalledTimes(2);
    const completes = f.calls.filter(([s]) => s.includes("poller_complete"));
    expect(completes[0]?.[1]?.[2]).toBe("Error");
    expect(completes[0]?.[1]?.[3]).toBe(30);
    expect(completes[1]?.[1]?.[3]).toBe(60);
    expect(JSON.stringify(l.error.mock.calls)).not.toContain("detail");
  });

  it("a success resets the failure counter", async () => {
    const f = fake(true);
    const deps = { pool: f.pool, holder: "w1", log: log(), rand: () => 1 };
    const boom = async () => {
      throw new Error("x");
    };
    await runHandlerOnce(deps, handler(boom));
    await runHandlerOnce(
      deps,
      handler(async () => undefined),
    );
    await runHandlerOnce(deps, handler(boom));
    const delays = f.calls
      .filter(([s]) => s.includes("poller_complete"))
      .map(([sql, p]) => (sql.includes("false") ? p?.[3] : "ok"));
    expect(delays).toEqual([30, "ok", 30]);
  });
});
