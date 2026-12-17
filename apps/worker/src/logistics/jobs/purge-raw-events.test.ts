import { describe, expect, it, vi } from "vitest";
import { runPurgePass } from "./purge-raw-events.js";
import type { Db, PoolLike } from "../types.js";

function poolOf(answers: object[]) {
  let n = 0;
  const calls: unknown[][] = [];
  const db: Db & { release(): void } = {
    release() {},
    async query(_sql: string, params: unknown[] = []) {
      calls.push(params);
      return { rows: [{ r: answers[Math.min(n++, answers.length - 1)] }] };
    },
  };
  const pool: PoolLike = { connect: async () => db };
  return { pool, calls };
}
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe("runPurgePass", () => {
  it("does nothing and stops at once when there is no retention row", async () => {
    const { pool, calls } = poolOf([{ result: "no_retention_row" }]);
    expect(await runPurgePass({ pool, log })).toEqual({
      result: "no_retention_row",
      batches: 0,
      events: 0,
      quotes: 0,
    });
    expect(calls).toHaveLength(1);
  });

  it("keeps going while the database says there is more, then stops", async () => {
    const { pool, calls } = poolOf([
      { result: "ok", events: 1000, quotes: 0, more: true },
      { result: "ok", events: 5, quotes: 2, more: false },
    ]);
    const s = await runPurgePass({ pool, log });
    expect(s).toEqual({ result: "ok", batches: 2, events: 1005, quotes: 2 });
    expect(calls).toHaveLength(2);
  });

  it("stops after 20 batches even if the database keeps saying more", async () => {
    const { pool, calls } = poolOf([{ result: "ok", events: 1, quotes: 0, more: true }]);
    await runPurgePass({ pool, log });
    expect(calls).toHaveLength(20);
  });

  it("stops on busy", async () => {
    const { pool } = poolOf([{ result: "busy" }]);
    expect((await runPurgePass({ pool, log })).result).toBe("busy");
  });
});
