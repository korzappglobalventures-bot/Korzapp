import { describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));

import { runDataExportsOnce, type FetchLike } from "./data-export.js";

const REQ = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const PATH = `users/${USER}/exports/${REQ}.json`;
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function fakeDb(opts: {
  claims: Array<object | null>;
  expired?: Array<{ request_id: string; file_path: string | null }>;
}) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  let n = 0;
  const db = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("claim_data_export")) return { rows: [{ c: opts.claims[n++] ?? null }] };
      if (sql.includes("build_export"))
        return { rows: [{ j: { phone_e164: "+910000000000", orders: [] } }] };
      if (sql.includes("list_expired_exports")) return { rows: opts.expired ?? [] };
      return { rows: [{}] };
    }),
  };
  const of = (frag: string) => calls.filter(([s]) => s.includes(frag));
  return { db, of };
}

const deps = (db: ReturnType<typeof fakeDb>["db"], f: FetchLike, logger = log()) => ({
  db,
  fetch: f,
  supabaseUrl: "https://example.test/",
  serviceKey: "svc-key-for-test",
  logger,
});

describe("runDataExportsOnce", () => {
  it("builds, uploads with the service key to the private bucket path, and marks ready with the size", async () => {
    const f = fakeDb({ claims: [{ request_id: REQ, file_path: PATH }] });
    const up = vi.fn(async () => ({ ok: true, status: 200 }));
    const s = await runDataExportsOnce(deps(f.db, up));
    expect(s.built).toBe(1);
    expect(up).toHaveBeenCalledTimes(1);
    const [url, init] = up.mock.calls[0] as unknown as [
      string,
      { method: string; headers: Record<string, string>; body: string },
    ];
    expect(url).toBe(
      `https://example.test/storage/v1/object/data-exports/users/${USER}/exports/${REQ}.json`,
    );
    expect(init.method).toBe("POST");
    expect(init.headers["authorization"]).toBe("Bearer svc-key-for-test");
    expect(init.headers["x-upsert"]).toBe("true");
    const complete = f.of("complete_data_export")[0]!;
    expect(complete[1]).toEqual([REQ, PATH, Buffer.byteLength(init.body, "utf8")]);
  });

  it("a failed upload puts the request back in the queue and logs ids only, never the file body", async () => {
    const f = fakeDb({ claims: [{ request_id: REQ, file_path: PATH }] });
    const l = log();
    const s = await runDataExportsOnce(deps(f.db, async () => ({ ok: false, status: 500 }), l));
    expect(s.failed).toBe(1);
    expect(f.of("complete_data_export")).toHaveLength(0);
    expect(f.of("fail_data_export")[0]![1]).toEqual([REQ, "upload_status_500"]);
    expect(JSON.stringify(l.error.mock.calls)).not.toContain("+910000000000");
  });

  it("nothing queued: no upload", async () => {
    const f = fakeDb({ claims: [] });
    const up = vi.fn(async () => ({ ok: true, status: 200 }));
    const s = await runDataExportsOnce(deps(f.db, up));
    expect(s).toEqual({ built: 0, failed: 0, expired: 0, expireErrors: 0 });
    expect(up).not.toHaveBeenCalled();
  });

  it("expiry: deletes the file then marks the request expired; a 404 still counts; another failure is left for the next pass", async () => {
    const f = fakeDb({
      claims: [],
      expired: [
        { request_id: "a", file_path: "users/x/exports/a.json" },
        { request_id: "b", file_path: "users/x/exports/b.json" },
        { request_id: "c", file_path: "users/x/exports/c.json" },
      ],
    });
    const del = vi.fn(async (url: string) => ({
      ok: !url.endsWith("a.json") && !url.endsWith("b.json"),
      status: url.endsWith("a.json") ? 404 : url.endsWith("b.json") ? 500 : 200,
    }));
    const s = await runDataExportsOnce(deps(f.db, del));
    expect(s.expired).toBe(2);
    expect(s.expireErrors).toBe(1);
    expect(f.of("mark_export_expired").map((c) => c[1]![0])).toEqual(["a", "c"]);
  });
});
