import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeSession,
  resetSupabaseMock,
  setAal,
  setSession,
  supabaseMock,
} from "../../../test/supabase-mock";
import {
  decideMfaStep,
  getMfaStep,
  getVerifiedFactorId,
  mapMfaError,
  startEnrollment,
  submitCode,
} from "./mfa";

vi.mock("../../../lib/supabase", async () => ({
  supabase: (await import("../../../test/supabase-mock")).supabaseMock,
}));

const mfa = supabaseMock.auth.mfa;

beforeEach(() => resetSupabaseMock());

describe("decideMfaStep", () => {
  it.each([
    [{ currentLevel: "aal2", nextLevel: "aal2" }, "ok"],
    [{ currentLevel: "aal1", nextLevel: "aal2" }, "verify"],
    [{ currentLevel: "aal1", nextLevel: "aal1" }, "enroll"],
    [{ currentLevel: null, nextLevel: null }, "enroll"],
  ] as const)("%j -> %s", (level, step) => {
    expect(decideMfaStep(level)).toBe(step);
  });
});

describe("getMfaStep", () => {
  it("fails closed on an error result and on a thrown call", async () => {
    setAal("error");
    expect(await getMfaStep()).toBe("error");
    mfa.getAuthenticatorAssuranceLevel.mockRejectedValue(new Error("offline"));
    expect(await getMfaStep()).toBe("error");
  });
});

describe("mapMfaError", () => {
  it.each([
    [{ code: "mfa_challenge_expired" }, "expired"],
    [{ code: "mfa_verification_failed" }, "wrong_code"],
    [{ status: 429 }, "rate_limited"],
    [{ code: "over_request_rate_limit" }, "rate_limited"],
    [{ name: "AuthRetryableFetchError", status: 0 }, "network"],
    [{ message: "Phone +919876543210 broke" }, "unavailable"],
    [null, "unavailable"],
  ] as const)("%j -> %s", (error, code) => {
    expect(mapMfaError(error)).toBe(code);
  });
});

describe("startEnrollment", () => {
  it("removes stale unverified factors, then enrols", async () => {
    mfa.listFactors.mockResolvedValue({
      data: {
        all: [
          { id: "stale", factor_type: "totp", status: "unverified" },
          { id: "keep", factor_type: "totp", status: "verified" },
        ],
        totp: [],
      },
      error: null,
    });
    const result = await startEnrollment();
    expect(mfa.unenroll).toHaveBeenCalledTimes(1);
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: "stale" });
    expect(result).toEqual({
      ok: true,
      value: { factorId: "factor-new", qrCode: expect.any(String), secret: "ABCDEFGHIJKLMNOP" },
    });
  });

  it("maps an enrol failure without leaking provider text", async () => {
    mfa.enroll.mockResolvedValue({ data: null, error: { message: "secret detail", status: 500 } });
    expect(await startEnrollment()).toEqual({ ok: false, error: "unavailable" });
  });
});

describe("startEnrollment without an email", () => {
  const qrFailure = {
    code: "unexpected_failure",
    message: "Error generating QR Code",
    status: 500,
  };
  it("names the phone-only account case", async () => {
    setSession(fakeSession()); // phone only, no email
    mfa.enroll.mockResolvedValue({ data: null, error: qrFailure });
    expect(await startEnrollment()).toEqual({ ok: false, error: "no_email" });
  });
  it("keeps the generic error when the account does have an email", async () => {
    setSession({ ...fakeSession(), user: { id: "u", email: "a@b.c" } } as never);
    mfa.enroll.mockResolvedValue({ data: null, error: qrFailure });
    expect(await startEnrollment()).toEqual({ ok: false, error: "unavailable" });
  });
});

describe("getVerifiedFactorId", () => {
  it("returns no_factor when none is verified", async () => {
    expect(await getVerifiedFactorId()).toEqual({ ok: false, error: "no_factor" });
  });
  it("returns the first verified factor", async () => {
    mfa.listFactors.mockResolvedValue({ data: { all: [], totp: [{ id: "f1" }] }, error: null });
    expect(await getVerifiedFactorId()).toEqual({ ok: true, value: "f1" });
  });
});

describe("submitCode", () => {
  it("rejects a malformed code without calling the server", async () => {
    expect(await submitCode("f1", "12345")).toEqual({ ok: false, error: "invalid_code" });
    expect(await submitCode("f1", "12345a")).toEqual({ ok: false, error: "invalid_code" });
    expect(mfa.challenge).not.toHaveBeenCalled();
  });

  it("challenges, verifies with the challenge id, and confirms AAL2", async () => {
    expect(await submitCode("f1", "123456")).toEqual({ ok: true, value: undefined });
    expect(mfa.verify).toHaveBeenCalledWith({
      factorId: "f1",
      challengeId: "challenge-1",
      code: "123456",
    });
  });

  it("maps a wrong code and an expired challenge", async () => {
    mfa.verify.mockResolvedValue({ data: null, error: { code: "mfa_verification_failed" } });
    expect(await submitCode("f1", "123456")).toEqual({ ok: false, error: "wrong_code" });
    mfa.verify.mockResolvedValue({ data: null, error: { code: "mfa_challenge_expired" } });
    expect(await submitCode("f1", "123456")).toEqual({ ok: false, error: "expired" });
  });

  it("reports a failed challenge call", async () => {
    mfa.challenge.mockResolvedValue({ data: null, error: { status: 429 } });
    expect(await submitCode("f1", "123456")).toEqual({ ok: false, error: "rate_limited" });
    expect(mfa.verify).not.toHaveBeenCalled();
  });

  it("does not trust a verify that leaves the session below AAL2", async () => {
    setAal("verify");
    expect(await submitCode("f1", "123456")).toEqual({ ok: false, error: "unavailable" });
  });

  it("maps a thrown network error", async () => {
    mfa.challenge.mockRejectedValue(
      Object.assign(new Error("x"), { name: "AuthRetryableFetchError" }),
    );
    expect(await submitCode("f1", "123456")).toEqual({ ok: false, error: "network" });
  });
});
