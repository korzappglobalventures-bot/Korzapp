import { describe, expect, it } from "vitest";
import {
  ADMIN_ENTRY_PERMISSIONS,
  checkAdminAccess,
  checkSellerAccess,
  type AccessRpc,
} from "./access";

const ok = <T>(data: T) => Promise.resolve({ data, error: null });
const fail = () => Promise.resolve({ data: null, error: { message: "boom" } });

function rpc(over: Partial<AccessRpc>): AccessRpc {
  return {
    hasPermission: () => ok(false),
    currentSellerIds: () => ok([]),
    ...over,
  };
}

describe("checkAdminAccess", () => {
  it("allows a user who holds any one entry permission", async () => {
    const held = new Set(["audit.view"]);
    expect(await checkAdminAccess(rpc({ hasPermission: (k) => ok(held.has(k)) }))).toBe("allowed");
  });

  it("denies a user who holds none of them", async () => {
    expect(await checkAdminAccess(rpc({}))).toBe("denied");
  });

  it("denies a seller-only or customer user (no platform permission)", async () => {
    expect(
      await checkAdminAccess(
        rpc({ hasPermission: () => ok(false), currentSellerIds: () => ok(["s1"]) }),
      ),
    ).toBe("denied");
  });

  it("fails closed: errors with no positive answer are 'error', never 'allowed'", async () => {
    expect(await checkAdminAccess(rpc({ hasPermission: () => fail() }))).toBe("error");
  });

  it("fails closed when the call throws", async () => {
    const throwing = rpc({ hasPermission: () => Promise.reject(new Error("network")) });
    expect(await checkAdminAccess(throwing)).toBe("error");
  });

  it("one failing check does not mask a successful positive answer", async () => {
    const mixed = rpc({
      hasPermission: (k) => (k === "orders.view" ? fail() : ok(k === "fees.edit")),
    });
    expect(await checkAdminAccess(mixed)).toBe("allowed");
  });

  it("one failing check plus no positive answer is 'error', not 'denied'", async () => {
    const mixed = rpc({ hasPermission: (k) => (k === "orders.view" ? fail() : ok(false)) });
    expect(await checkAdminAccess(mixed)).toBe("error");
  });

  it("only asks for keys that look like real permission keys", () => {
    for (const key of ADMIN_ENTRY_PERMISSIONS) {
      expect(key).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
    }
  });
});

describe("checkSellerAccess", () => {
  it("allows a user scoped to a seller", async () => {
    expect(await checkSellerAccess(rpc({ currentSellerIds: () => ok(["s1"]) }))).toBe("allowed");
  });

  it("denies a user with no seller scope", async () => {
    expect(await checkSellerAccess(rpc({ currentSellerIds: () => ok([]) }))).toBe("denied");
  });

  it("fails closed on an error, a null result or a throw", async () => {
    expect(await checkSellerAccess(rpc({ currentSellerIds: () => fail() }))).toBe("error");
    expect(await checkSellerAccess(rpc({ currentSellerIds: () => ok(null as never) }))).toBe(
      "error",
    );
    expect(
      await checkSellerAccess(rpc({ currentSellerIds: () => Promise.reject(new Error("x")) })),
    ).toBe("error");
  });
});
