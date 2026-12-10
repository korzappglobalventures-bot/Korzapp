import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetSupabaseMock, setPermissions, supabaseMock } from "../../test/supabase-mock";
import { clearAccessCache, getAccess } from "./access";
import { sendOtp, signOut, verifyOtp } from "./actions";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const { auth } = supabaseMock;

describe("sendOtp", () => {
  beforeEach(resetSupabaseMock);

  it("rejects a bad number without calling Supabase", async () => {
    expect(await sendOtp({ phone: "12345" })).toEqual({ ok: false, error: "invalid_phone" });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("sends an SMS to the +91 number and never creates an account (admins must already exist)", async () => {
    expect(await sendOtp({ phone: "9876543210" })).toEqual({ ok: true });
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      phone: "+919876543210",
      options: { channel: "sms", shouldCreateUser: false },
    });
  });

  it("maps a provider error to a code, never raw text", async () => {
    auth.signInWithOtp.mockResolvedValue({
      data: {},
      error: { status: 429, message: "+919876543210" },
    });
    expect(await sendOtp({ phone: "9876543210" })).toEqual({ ok: false, error: "rate_limited" });
  });

  it("reports 'network' when the call throws", async () => {
    auth.signInWithOtp.mockRejectedValue(new Error("offline"));
    expect(await sendOtp({ phone: "9876543210" })).toEqual({ ok: false, error: "network" });
  });
});

describe("verifyOtp", () => {
  beforeEach(resetSupabaseMock);

  it("rejects a bad number or a code of the wrong length before calling Supabase", async () => {
    expect(await verifyOtp({ phone: "1", code: "123456" })).toEqual({
      ok: false,
      error: "invalid_phone",
    });
    expect(await verifyOtp({ phone: "9876543210", code: "12" })).toEqual({
      ok: false,
      error: "invalid_code",
    });
    expect(await verifyOtp({ phone: "9876543210", code: "12345a" })).toEqual({
      ok: false,
      error: "invalid_code",
    });
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it("verifies the SMS code for the +91 number", async () => {
    expect(await verifyOtp({ phone: "9876543210", code: "123456" })).toEqual({ ok: true });
    expect(auth.verifyOtp).toHaveBeenCalledWith({
      phone: "+919876543210",
      token: "123456",
      type: "sms",
    });
  });

  it("maps a wrong or expired code to invalid_code", async () => {
    auth.verifyOtp.mockResolvedValue({ data: {}, error: { status: 400, code: "otp_expired" } });
    expect(await verifyOtp({ phone: "9876543210", code: "123456" })).toEqual({
      ok: false,
      error: "invalid_code",
    });
  });

  it("reports 'network' when the call throws", async () => {
    auth.verifyOtp.mockRejectedValue(new Error("offline"));
    expect(await verifyOtp({ phone: "9876543210", code: "123456" })).toEqual({
      ok: false,
      error: "network",
    });
  });
});

describe("signOut", () => {
  beforeEach(() => {
    resetSupabaseMock();
    clearAccessCache();
  });

  it("signs out and forgets the cached access answer", async () => {
    setPermissions(["orders.view"]);
    await getAccess("user-1");
    const afterCheck = supabaseMock.rpc.mock.calls.length;
    await getAccess("user-1");
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(afterCheck);

    await signOut();
    expect(auth.signOut).toHaveBeenCalledTimes(1);

    await getAccess("user-1");
    expect(supabaseMock.rpc.mock.calls.length).toBeGreaterThan(afterCheck);
  });
});
