// Sandbox provider: sends NOTHING. Used while no SMS provider keys exist (MSG91 is blocked on DLT
// approval, docs/PHASES.md P0-5). It records that a send would have happened, with the phone
// masked, so the whole hook path (signature, validation, dispatch, response) can be exercised
// end to end.
//
// Reading the code: Supabase Auth generates the OTP, so a sandbox cannot pick one. For a number
// you control, set SMS_SANDBOX_LOG_OTP=true (dev/local only, enforced in config.ts) and read the
// code from the function log. For FIXED codes use Supabase's own test numbers instead: Auth
// skips the hook for those entirely (see this folder's README).

import { maskPhone } from "../phone.ts";
import type { LogFn, SendResult, SmsMessage, SmsProvider } from "./types.ts";

export function createSandboxProvider(opts: { logOtp: boolean; log: LogFn }): SmsProvider {
  return {
    name: "sandbox",
    send(message: SmsMessage): Promise<SendResult> {
      opts.log({
        event: "sms.sandbox",
        request_id: message.requestId,
        phone: maskPhone(message.to),
        ...(opts.logOtp ? { otp: message.otp } : {}),
      });
      return Promise.resolve({ ok: true, providerRef: `sandbox-${message.requestId}` });
    },
  };
}
