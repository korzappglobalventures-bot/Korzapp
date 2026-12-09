import { describe, expect, it } from "vitest";
import {
  flowReducer,
  formatNationalNumber,
  initialFlowState,
  secondsLeft,
  type FlowState,
} from "./phone-otp-flow";

const at = (patch: Partial<FlowState>): FlowState => ({ ...initialFlowState, ...patch });

describe("flowReducer", () => {
  it("starts on the phone step with nothing pending", () => {
    expect(initialFlowState).toMatchObject({
      step: "phone",
      pending: null,
      error: null,
      done: false,
    });
  });

  it("typing clears a stale error and field error", () => {
    const s = flowReducer(at({ error: "rate_limited", fieldError: "phone" }), {
      type: "phoneChanged",
      value: "98",
    });
    expect(s).toMatchObject({ phone: "98", error: null, fieldError: null });
  });

  it("marks a send as in flight and clears the previous error", () => {
    const s = flowReducer(at({ error: "network", notice: "resent" }), { type: "sendStarted" });
    expect(s).toMatchObject({ pending: "send", error: null, notice: null });
  });

  it("moves to the code step on success and starts the resend cooldown from the given time", () => {
    const s = flowReducer(at({ pending: "send", phone: "9876543210", code: "123" }), {
      type: "sendSucceeded",
      now: 1_000,
      cooldownMs: 60_000,
      resend: false,
    });
    expect(s).toMatchObject({
      step: "otp",
      pending: null,
      code: "",
      resendAvailableAt: 61_000,
      now: 1_000,
      notice: null,
    });
  });

  it("flags a resend so the form can say a new code is coming", () => {
    const s = flowReducer(at({ step: "otp", pending: "send" }), {
      type: "sendSucceeded",
      now: 5,
      cooldownMs: 1_000,
      resend: true,
    });
    expect(s.notice).toBe("resent");
  });

  it("stays on the current step and shows the error when sending fails", () => {
    const s = flowReducer(at({ pending: "send" }), { type: "sendFailed", error: "rate_limited" });
    expect(s).toMatchObject({ step: "phone", pending: null, error: "rate_limited" });
  });

  it("clears a wrong code after a failed verification so it is not resubmitted", () => {
    const s = flowReducer(at({ step: "otp", pending: "verify", code: "111111" }), {
      type: "verifyFailed",
      error: "invalid_code",
    });
    expect(s).toMatchObject({ pending: null, code: "", error: "invalid_code", done: false });
  });

  it("locks the form on success", () => {
    const s = flowReducer(at({ step: "otp", pending: "verify" }), { type: "verifySucceeded" });
    expect(s).toMatchObject({ done: true, pending: null });
  });

  it("advances the countdown clock on tick", () => {
    expect(flowReducer(at({ now: 1 }), { type: "tick", now: 2_000 }).now).toBe(2_000);
  });

  it("changing the number returns to the phone step but keeps what was typed", () => {
    const s = flowReducer(
      at({
        step: "otp",
        phone: "9876543210",
        code: "12",
        error: "invalid_code",
        resendAvailableAt: 9,
      }),
      { type: "changeNumber" },
    );
    expect(s).toEqual({ ...initialFlowState, phone: "9876543210" });
  });
});

describe("secondsLeft", () => {
  it("rounds up so the user never sees 0 while a second remains", () => {
    expect(secondsLeft(60_000, 0)).toBe(60);
    expect(secondsLeft(60_000, 59_001)).toBe(1);
  });
  it("is zero once the cooldown has passed or never started", () => {
    expect(secondsLeft(60_000, 60_000)).toBe(0);
    expect(secondsLeft(60_000, 99_999)).toBe(0);
    expect(secondsLeft(null, 5)).toBe(0);
  });
});

describe("formatNationalNumber", () => {
  it("groups ten digits as 5 + 5", () =>
    expect(formatNationalNumber("9876543210")).toBe("98765 43210"));
  it("leaves anything else untouched", () => expect(formatNationalNumber("98765")).toBe("98765"));
});
