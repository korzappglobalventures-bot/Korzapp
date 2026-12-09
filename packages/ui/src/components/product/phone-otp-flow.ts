// State machine for the phone-OTP sign-in form. Pure on purpose (no React, no clock, no network):
// the component feeds it events and the clock, so every transition is unit-tested without a browser.

export type Step = "phone" | "otp";
export type FieldName = "phone" | "code";

export interface FlowState {
  step: Step;
  /** 10-digit national number, digits only. */
  phone: string;
  code: string;
  /** A request is in flight. Used to block double submits and show the busy label. */
  pending: "send" | "verify" | null;
  /** Error code from the server, resolved to text by the form's messages. */
  error: string | null;
  /** Client-side validation failure, shown under the field. */
  fieldError: FieldName | null;
  /** Epoch ms from which another code may be requested. */
  resendAvailableAt: number | null;
  /** Last clock reading, set by sendSucceeded and `tick`, so the countdown needs no setState in an effect. */
  now: number;
  notice: "resent" | null;
  /** The code was accepted. The form stays locked while the app redirects. */
  done: boolean;
}

export const initialFlowState: FlowState = {
  step: "phone",
  phone: "",
  code: "",
  pending: null,
  error: null,
  fieldError: null,
  resendAvailableAt: null,
  now: 0,
  notice: null,
  done: false,
};

export type FlowAction =
  | { type: "phoneChanged"; value: string }
  | { type: "codeChanged"; value: string }
  | { type: "fieldInvalid"; field: FieldName }
  | { type: "sendStarted" }
  | { type: "sendSucceeded"; now: number; cooldownMs: number; resend: boolean }
  | { type: "sendFailed"; error: string }
  | { type: "verifyStarted" }
  | { type: "verifyFailed"; error: string }
  | { type: "verifySucceeded" }
  | { type: "tick"; now: number }
  | { type: "changeNumber" };

export function flowReducer(state: FlowState, action: FlowAction): FlowState {
  switch (action.type) {
    case "phoneChanged":
      return { ...state, phone: action.value, fieldError: null, error: null };
    case "codeChanged":
      return { ...state, code: action.value, fieldError: null, error: null };
    case "fieldInvalid":
      return { ...state, fieldError: action.field, error: null };
    case "sendStarted":
      return { ...state, pending: "send", error: null, fieldError: null, notice: null };
    case "sendSucceeded":
      return {
        ...state,
        step: "otp",
        pending: null,
        code: "",
        error: null,
        resendAvailableAt: action.now + action.cooldownMs,
        now: action.now,
        notice: action.resend ? "resent" : null,
      };
    case "sendFailed":
      return { ...state, pending: null, error: action.error };
    case "verifyStarted":
      return { ...state, pending: "verify", error: null, fieldError: null, notice: null };
    case "verifyFailed":
      // Clear the wrong code so the next attempt starts empty instead of resubmitting it.
      return { ...state, pending: null, error: action.error, code: "" };
    case "verifySucceeded":
      return { ...state, pending: null, error: null, done: true };
    case "tick":
      return { ...state, now: action.now };
    case "changeNumber":
      return { ...initialFlowState, phone: state.phone };
  }
}

/** Whole seconds left before a new code may be requested, rounded up, never negative. */
export function secondsLeft(resendAvailableAt: number | null, now: number): number {
  if (resendAvailableAt === null) return 0;
  return Math.max(0, Math.ceil((resendAvailableAt - now) / 1000));
}

/** `9876543210` becomes `98765 43210`, which is how people read and check their own number. */
export function formatNationalNumber(national: string): string {
  return national.length === 10 ? `${national.slice(0, 5)} ${national.slice(5)}` : national;
}
