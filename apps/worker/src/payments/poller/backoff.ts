// Backoff for the single payments poller (docs/RAZORPAY-PLAN.md D4: "token bucket and full-jitter backoff on 429"). Pure functions, no clock and no
// randomness of their own, so the tests are exact. A failed handler waits at least `base` seconds and at most min(cap, base * 2^(failures-1)); the jitter
// spreads several workers apart. No numeric Razorpay rate limit is published [U], so the numbers are developer defaults (a technical value).
import { RazorpayApiError } from "../adapters/razorpay-http.js";

export interface BackoffOptions {
  baseSeconds: number;
  capSeconds: number;
}

export const DEFAULT_BACKOFF: BackoffOptions = { baseSeconds: 30, capSeconds: 900 };

/** Delay in whole seconds after the `failures`-th failure in a row (1 = the first). `rand` returns [0, 1). Full jitter above the base. */
export function backoffSeconds(
  failures: number,
  opts: BackoffOptions = DEFAULT_BACKOFF,
  rand: () => number = Math.random,
  floorSeconds = 0,
): number {
  const n = Math.max(1, Math.floor(failures));
  const ceiling = Math.min(opts.capSeconds, opts.baseSeconds * 2 ** Math.min(n - 1, 30));
  const jittered = opts.baseSeconds + rand() * Math.max(0, ceiling - opts.baseSeconds);
  return Math.ceil(Math.max(floorSeconds, Math.min(opts.capSeconds, jittered)));
}

export interface ErrorClass {
  /** stored in payments.poller_state.last_error_class: letters, digits and underscore only, no message, never a value */
  errorClass: string;
  /** a rate-limited or rejected-key call must not be repeated soon */
  floorSeconds: number;
}

/** Names a failure without ever putting a message, a key or a body anywhere. */
export function classifyError(err: unknown): ErrorClass {
  if (err instanceof RazorpayApiError) {
    if (err.status === 429) return { errorClass: "rate_limited", floorSeconds: 60 };
    if (err.status === 401 || err.status === 403)
      return { errorClass: "auth_rejected", floorSeconds: 600 };
    if (err.status === 0) return { errorClass: "network", floorSeconds: 0 };
    if (err.status >= 500) return { errorClass: "provider_5xx", floorSeconds: 0 };
    return { errorClass: "provider_4xx", floorSeconds: 120 };
  }
  const name = err instanceof Error ? err.constructor.name : typeof err;
  return { errorClass: /^[A-Za-z0-9_]{1,60}$/.test(name) ? name : "error", floorSeconds: 0 };
}
