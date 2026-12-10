"use client";

import { isIndianMobile, toNationalDigits } from "@korza/shared";
import { useEffect, useReducer, useRef } from "react";
import { cn } from "../../lib/cn";
import { Alert } from "../ui/alert";
import { Button } from "../ui/button";
import { DigitsInput } from "../ui/digits-input";
import { Field } from "../ui/field";
import type { AuthMessages } from "./auth-messages";
import { flowReducer, formatNationalNumber, initialFlowState, secondsLeft } from "./phone-otp-flow";

export type AuthResult = { ok: true } | { ok: false; error: string };

export interface PhoneOtpFormProps {
  messages: AuthMessages;
  /** `phone` is the 10-digit national number. The app turns it into +91… and calls Supabase. */
  onSendOtp: (input: { phone: string }) => Promise<AuthResult>;
  onVerifyOtp: (input: { phone: string; code: string }) => Promise<AuthResult>;
  /** Called once the code is accepted. The app redirects; the form stays locked meanwhile. */
  onSuccess: () => void;
  otpLength: number;
  resendCooldownSeconds: number;
  /** Touch-target size of every control: "default" 44 px (storefront, admin), "lg" 48 px (seller). */
  size?: "default" | "lg";
  className?: string;
}

/**
 * Phone-number then code sign-in, shared by the storefront, seller and admin apps. Sign-in and
 * sign-up are one flow: a new number simply becomes a new account. No password, no marketing
 * consent bundled in (docs/DESIGN.md section 6.1: no forced action).
 */
export function PhoneOtpForm({
  messages,
  onSendOtp,
  onVerifyOtp,
  onSuccess,
  otpLength,
  resendCooldownSeconds,
  size = "default",
  className,
}: PhoneOtpFormProps) {
  const [state, dispatch] = useReducer(flowReducer, initialFlowState);
  const phoneRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const previousStep = useRef(state.step);

  // Move focus with the step (WCAG 2.4.3). Skipped on first render so the page does not open with
  // the on-screen keyboard already covering half of it.
  useEffect(() => {
    if (previousStep.current === state.step) return;
    previousStep.current = state.step;
    (state.step === "otp" ? codeRef : phoneRef).current?.focus();
  }, [state.step]);

  // Resend countdown: ticks only while a cooldown is running. The clock lives in the reducer, so
  // the first reading after a send is exact and no state is set synchronously inside the effect.
  const { step, resendAvailableAt } = state;
  useEffect(() => {
    if (step !== "otp" || resendAvailableAt === null) return;
    const timer = setInterval(() => {
      const current = Date.now();
      dispatch({ type: "tick", now: current });
      if (current >= resendAvailableAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [step, resendAvailableAt]);

  const busy = state.pending !== null || state.done;
  const errorText = state.error
    ? (messages.errors[state.error] ?? messages.errors.unavailable)
    : null;

  async function sendCode(resend: boolean) {
    if (busy) return;
    if (!isIndianMobile(state.phone)) {
      dispatch({ type: "fieldInvalid", field: "phone" });
      phoneRef.current?.focus();
      return;
    }
    dispatch({ type: "sendStarted" });
    let result: AuthResult;
    try {
      result = await onSendOtp({ phone: state.phone });
    } catch {
      result = { ok: false, error: "network" };
    }
    if (result.ok) {
      dispatch({
        type: "sendSucceeded",
        now: Date.now(),
        cooldownMs: resendCooldownSeconds * 1000,
        resend,
      });
    } else {
      dispatch({ type: "sendFailed", error: result.error });
    }
  }

  async function verifyCode() {
    if (busy) return;
    if (state.code.length !== otpLength) {
      dispatch({ type: "fieldInvalid", field: "code" });
      codeRef.current?.focus();
      return;
    }
    dispatch({ type: "verifyStarted" });
    let result: AuthResult;
    try {
      result = await onVerifyOtp({ phone: state.phone, code: state.code });
    } catch {
      result = { ok: false, error: "network" };
    }
    if (result.ok) {
      dispatch({ type: "verifySucceeded" });
      onSuccess();
    } else {
      dispatch({ type: "verifyFailed", error: result.error });
      codeRef.current?.focus();
    }
  }

  if (state.step === "phone") {
    return (
      <form
        noValidate
        className={cn("space-y-5", className)}
        onSubmit={(event) => {
          event.preventDefault();
          void sendCode(false);
        }}
      >
        <h1 className="text-2xl font-semibold tracking-tight">{messages.phone.title}</h1>
        {errorText ? <Alert variant="error">{errorText}</Alert> : null}
        <Field
          label={messages.phone.label}
          hint={messages.phone.hint}
          error={state.fieldError === "phone" ? messages.phone.invalid : undefined}
          required
        >
          {(control) => (
            <div className="flex gap-2">
              <span
                className={cn(
                  "flex items-center rounded-md border border-border bg-muted px-3 text-base text-muted-foreground",
                  size === "lg" ? "h-12" : "h-11",
                )}
              >
                +91
              </span>
              <DigitsInput
                {...control}
                ref={phoneRef}
                size={size}
                name="phone"
                className="min-w-0 flex-1"
                autoComplete="tel-national"
                enterKeyHint="go"
                maxDigits={10}
                sanitize={toNationalDigits}
                value={state.phone}
                readOnly={busy}
                onValueChange={(value) => dispatch({ type: "phoneChanged", value })}
              />
            </div>
          )}
        </Field>
        <Button type="submit" block size={size} loading={state.pending === "send"}>
          {state.pending === "send" ? messages.phone.submitting : messages.phone.submit}
        </Button>
      </form>
    );
  }

  const seconds = secondsLeft(state.resendAvailableAt, state.now);
  return (
    <form
      noValidate
      className={cn("space-y-5", className)}
      onSubmit={(event) => {
        event.preventDefault();
        void verifyCode();
      }}
    >
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{messages.otp.title}</h1>
        <p className="text-muted-foreground">
          {messages.otp.description(formatNationalNumber(state.phone))}
        </p>
      </div>
      {state.notice === "resent" ? <Alert variant="info">{messages.otp.resent}</Alert> : null}
      {errorText ? <Alert variant="error">{errorText}</Alert> : null}
      {state.done ? <Alert variant="success">{messages.success}</Alert> : null}
      <Field
        label={messages.otp.label}
        error={state.fieldError === "code" ? messages.otp.invalid : undefined}
        required
      >
        {(control) => (
          <DigitsInput
            {...control}
            ref={codeRef}
            size={size}
            name="code"
            className="text-center text-2xl tabular-nums"
            autoComplete="one-time-code"
            enterKeyHint="go"
            maxDigits={otpLength}
            value={state.code}
            readOnly={busy}
            onValueChange={(value) => dispatch({ type: "codeChanged", value })}
          />
        )}
      </Field>
      <Button type="submit" block size={size} loading={state.pending === "verify" || state.done}>
        {state.pending === "verify" || state.done ? messages.otp.submitting : messages.otp.submit}
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <Button
          variant="link"
          size={size}
          disabled={busy}
          onClick={() => dispatch({ type: "changeNumber" })}
        >
          {messages.otp.changeNumber}
        </Button>
        <Button
          variant="link"
          size={size}
          disabled={busy || seconds > 0}
          onClick={() => void sendCode(true)}
        >
          {seconds > 0 ? messages.otp.resendIn(seconds) : messages.otp.resend}
        </Button>
      </div>
    </form>
  );
}
