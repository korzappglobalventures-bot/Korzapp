import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetSupabaseMock, setSellerScope, supabaseMock } from "../../test/supabase-mock";
import { clearAccessCache, getAccess } from "./access";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const rpcCalls = () => supabaseMock.rpc.mock.calls.length;

describe("seller getAccess", () => {
  beforeEach(() => {
    resetSupabaseMock();
    clearAccessCache();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("is allowed when the user is scoped to a seller", async () => {
    setSellerScope(["seller-1"]);
    expect(await getAccess("user-1")).toBe("allowed");
    expect(supabaseMock.schema).toHaveBeenCalledWith("api");
  });

  it("is denied when the user has no seller scope", async () => {
    setSellerScope([]);
    expect(await getAccess("user-1")).toBe("denied");
  });

  it("fails closed with 'error' when the check itself fails", async () => {
    setSellerScope("error");
    expect(await getAccess("user-1")).toBe("error");
  });

  it("remembers only a positive answer, for 60 seconds", async () => {
    setSellerScope(["seller-1"]);
    await getAccess("user-1");
    await getAccess("user-1");
    expect(rpcCalls()).toBe(1);

    vi.advanceTimersByTime(59_000);
    await getAccess("user-1");
    expect(rpcCalls()).toBe(1);

    vi.advanceTimersByTime(2_000);
    await getAccess("user-1");
    expect(rpcCalls()).toBe(2);
  });

  it("re-checks every time after denied or error, so a new scope applies on the next navigation", async () => {
    setSellerScope([]);
    await getAccess("user-1");
    setSellerScope("error");
    expect(await getAccess("user-1")).toBe("error");
    setSellerScope(["seller-1"]);
    expect(await getAccess("user-1")).toBe("allowed");
    expect(rpcCalls()).toBe(3);
  });

  it("does not hand one user's cached answer to another user", async () => {
    setSellerScope(["seller-1"]);
    await getAccess("user-1");
    setSellerScope([]);
    expect(await getAccess("user-2")).toBe("denied");
  });

  it("clearAccessCache forces a fresh check", async () => {
    setSellerScope(["seller-1"]);
    await getAccess("user-1");
    clearAccessCache();
    await getAccess("user-1");
    expect(rpcCalls()).toBe(2);
  });
});
