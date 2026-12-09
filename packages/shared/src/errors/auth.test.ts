import { describe, expect, it } from "vitest";
import { mapAuthError } from "./auth";

describe("mapAuthError", () => {
  it.each(["send", "verify"] as const)("maps rate limits on %s", (step) => {
    expect(mapAuthError({ code: "over_sms_send_rate_limit", status: 429 }, step)).toBe(
      "rate_limited",
    );
    expect(mapAuthError({ code: "over_request_rate_limit" }, step)).toBe("rate_limited");
    expect(mapAuthError({ status: 429 }, step)).toBe("rate_limited");
  });

  it.each(["send", "verify"] as const)("maps a dropped connection on %s", (step) => {
    expect(mapAuthError({ name: "AuthRetryableFetchError", status: 0 }, step)).toBe("network");
    expect(mapAuthError({ status: 0 }, step)).toBe("network");
  });

  it("treats a rejected token on verify as a wrong or expired code", () => {
    expect(mapAuthError({ code: "otp_expired", status: 403 }, "verify")).toBe("invalid_code");
    expect(mapAuthError({ status: 400 }, "verify")).toBe("invalid_code");
    expect(mapAuthError({ code: "validation_failed", status: 422 }, "verify")).toBe("invalid_code");
  });

  it("does not blame the code when verify fails on our side", () => {
    expect(mapAuthError({ status: 500, code: "unexpected_failure" }, "verify")).toBe("unavailable");
  });

  it("maps send failures", () => {
    expect(mapAuthError({ code: "validation_failed", status: 422 }, "send")).toBe("invalid_phone");
    expect(mapAuthError({ code: "phone_provider_disabled" }, "send")).toBe("unavailable");
    // the Send SMS hook failing (our function refused or errored) reaches the user as a 500
    expect(mapAuthError({ code: "unexpected_failure", status: 500 }, "send")).toBe("unavailable");
    expect(mapAuthError({}, "send")).toBe("unavailable");
  });
});
