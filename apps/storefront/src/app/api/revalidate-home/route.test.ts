import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidateTag = vi.fn();
const rpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: (...a: unknown[]) => revalidateTag(...a) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ schema: () => ({ rpc: (...a: unknown[]) => rpc(...a) }) }),
}));

import { NextRequest } from "next/server";
import { OPTIONS, POST } from "./route";

const call = (headers: Record<string, string>, method = "POST") =>
  new NextRequest("http://localhost:3100/api/revalidate-home", { method, headers });

beforeEach(() => {
  revalidateTag.mockReset();
  rpc.mockReset();
  process.env["NEXT_PUBLIC_SUPABASE_URL"] = "http://example.invalid";
  process.env["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"] = "pk";
  process.env["HOME_REVALIDATE_ORIGINS"] = "http://localhost:5175";
});

describe("POST /api/revalidate-home", () => {
  it("refuses a call with no token", async () => {
    const res = await POST(call({ origin: "http://localhost:5175" }));
    expect(res.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("refuses a browser origin that is not listed, before asking the database", async () => {
    const res = await POST(call({ origin: "https://evil.example", authorization: "Bearer t" }));
    expect(res.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("refuses a person who does not hold cms.edit", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    const res = await POST(call({ origin: "http://localhost:5175", authorization: "Bearer t" }));
    expect(res.status).toBe(403);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("answers 401 for a token the database rejects, 502 for another failure", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "JWT expired" } });
    expect((await POST(call({ authorization: "Bearer t" }))).status).toBe(401);
    rpc.mockResolvedValueOnce({ data: null, error: { message: "connection reset" } });
    expect((await POST(call({ authorization: "Bearer t" }))).status).toBe(502);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("expires the cms:home tag for a person who holds cms.edit, and allows the admin origin", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    const res = await POST(call({ origin: "http://localhost:5175", authorization: "Bearer t" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5175");
    expect(rpc).toHaveBeenCalledWith("has_permission", { p_key: "cms.edit" });
    expect(revalidateTag).toHaveBeenCalledWith("cms:home", { expire: 0 });
  });
});

describe("OPTIONS /api/revalidate-home", () => {
  it("answers the preflight for the admin origin only", async () => {
    const ok = await OPTIONS(call({ origin: "http://localhost:5175" }, "OPTIONS"));
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-headers")).toContain("authorization");
    const no = await OPTIONS(call({ origin: "https://evil.example" }, "OPTIONS"));
    expect(no.status).toBe(403);
  });
});
