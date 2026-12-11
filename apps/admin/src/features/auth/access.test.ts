import { ADMIN_ENTRY_PERMISSIONS } from "@korza/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetSupabaseMock, setPermissions, supabaseMock } from "../../test/supabase-mock";
import { clearAccessCache, getAccess } from "./access";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const rpcCalls = () => supabaseMock.rpc.mock.calls.length;

describe("admin getAccess", () => {
  beforeEach(() => {
    resetSupabaseMock();
    clearAccessCache();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("is allowed when the user holds any one admin entry permission", async () => {
    setPermissions(["audit.view"]);
    expect(await getAccess("user-1")).toBe("allowed");
    expect(supabaseMock.schema).toHaveBeenCalledWith("api");
    expect(supabaseMock.rpc).toHaveBeenCalledWith("holds_permission", expect.any(Object));
  });

  it("checks every entry permission before denying", async () => {
    setPermissions([]);
    expect(await getAccess("user-1")).toBe("denied");
    expect(rpcCalls()).toBe(ADMIN_ENTRY_PERMISSIONS.length);
  });

  it("is denied for a permission that is not an admin entry key", async () => {
    setPermissions(["catalog.edit"]);
    expect(await getAccess("user-1")).toBe("denied");
  });

  it("fails closed with 'error' when the check itself fails", async () => {
    setPermissions("error");
    expect(await getAccess("user-1")).toBe("error");
  });

  it("remembers only a positive answer, for 60 seconds", async () => {
    setPermissions(["orders.view"]);
    await getAccess("user-1");
    const afterFirst = rpcCalls();
    await getAccess("user-1");
    expect(rpcCalls()).toBe(afterFirst);

    vi.advanceTimersByTime(61_000);
    await getAccess("user-1");
    expect(rpcCalls()).toBeGreaterThan(afterFirst);
  });

  it("re-checks every time after denied or error, so a revoked or granted role applies on the next navigation", async () => {
    setPermissions([]);
    expect(await getAccess("user-1")).toBe("denied");
    setPermissions("error");
    expect(await getAccess("user-1")).toBe("error");
    setPermissions(["fees.edit"]);
    expect(await getAccess("user-1")).toBe("allowed");
  });

  it("does not hand one user's cached answer to another user", async () => {
    setPermissions(["orders.view"]);
    await getAccess("user-1");
    setPermissions([]);
    expect(await getAccess("user-2")).toBe("denied");
  });

  it("clearAccessCache forces a fresh check", async () => {
    setPermissions(["orders.view"]);
    await getAccess("user-1");
    const before = rpcCalls();
    clearAccessCache();
    await getAccess("user-1");
    expect(rpcCalls()).toBeGreaterThan(before);
  });
});
