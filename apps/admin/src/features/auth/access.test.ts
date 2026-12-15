import { ADMIN_ENTRY_PERMISSIONS } from "@korza/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetSupabaseMock, setPermissions, supabaseMock } from "../../test/supabase-mock";
import { clearAccessCache, getAccess } from "./access";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const rpcCalls = () => supabaseMock.rpc.mock.calls.length;
const called = (name: string) => supabaseMock.rpc.mock.calls.some((c) => c[0] === name);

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
    // every entry key, then one question about a waiting invitation (which the mock fails: still denied)
    expect(rpcCalls()).toBe(ADMIN_ENTRY_PERMISSIONS.length + 1);
  });

  it("is denied for a permission that is not an admin entry key", async () => {
    setPermissions(["catalog.edit"]);
    expect(await getAccess("user-1")).toBe("denied");
  });

  // Intended and pinned (staff access follow-ups, DBSCHEMA C-119): `admins.manage` is NOT an entry key. A person who holds only that
  // permission cannot enter the admin app; the owners of the desk (super_admin) get in through other keys. Do not add it to
  // ADMIN_ENTRY_PERMISSIONS without a decision (PHASES section 15 #45).
  it("denies a person who holds only admins.manage and no entry permission", async () => {
    expect(ADMIN_ENTRY_PERMISSIONS as readonly string[]).not.toContain("admins.manage");
    setPermissions(["admins.manage"]);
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

  describe("an approved invitation (migration 0112)", () => {
    function serve(handlers: Record<string, () => { data: unknown; error: unknown }>) {
      supabaseMock.rpc.mockImplementation(async (name) => {
        const h = handlers[name];
        return h ? h() : { data: false, error: null };
      });
    }
    const pending = () => ({
      data: { pending: true, expires_at: "2026-12-20T00:00:00Z" },
      error: null,
    });

    it("sends an invited person at aal1 on to the TOTP step, and does not remember it", async () => {
      serve({
        my_staff_invitation: pending,
        activate_staff_membership: () => ({ data: null, error: { message: "aal2_required" } }),
      });
      expect(await getAccess("user-1")).toBe("allowed");
      const before = rpcCalls();
      await getAccess("user-1");
      expect(rpcCalls()).toBeGreaterThan(before);
    });

    it("activates the invitation at aal2 and then asks the role gate again", async () => {
      let activated = false;
      serve({
        my_staff_invitation: pending,
        activate_staff_membership: () => {
          activated = true;
          return { data: { activated: 1 }, error: null };
        },
        holds_permission: () => ({ data: activated, error: null }),
      });
      expect(await getAccess("user-1")).toBe("allowed");
      expect(called("activate_staff_membership")).toBe(true);
      // the next check finds the role directly and no longer asks about an invitation
      const invitations = () =>
        supabaseMock.rpc.mock.calls.filter((c) => c[0] === "my_staff_invitation").length;
      const before = invitations();
      expect(await getAccess("user-1")).toBe("allowed");
      expect(invitations()).toBe(before);
    });

    it("stays denied when nothing is waiting, and never tries to activate", async () => {
      serve({
        my_staff_invitation: () => ({ data: { pending: false, expires_at: null }, error: null }),
      });
      expect(await getAccess("user-1")).toBe("denied");
      expect(called("activate_staff_membership")).toBe(false);
    });

    it("stays denied when the invitation is gone by the time of activation (expired)", async () => {
      serve({
        my_staff_invitation: pending,
        activate_staff_membership: () => ({ data: null, error: { message: "not_found" } }),
      });
      expect(await getAccess("user-1")).toBe("denied");
    });

    it("stays denied when the invitation lookup fails", async () => {
      serve({ my_staff_invitation: () => ({ data: null, error: { message: "rpc failed" } }) });
      expect(await getAccess("user-1")).toBe("denied");
    });

    it("never asks about an invitation when the role gate itself failed", async () => {
      setPermissions("error");
      expect(await getAccess("user-1")).toBe("error");
      expect(called("my_staff_invitation")).toBe(false);
    });
  });
});
