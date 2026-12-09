// Provider seam for the Send SMS hook. Providers are server-side, return a canonical result, and
// never throw for provider-side failures (docs/05-system-design.md D12). `code` is a short stable
// token that is safe to log and to hand back to Supabase Auth: it never carries provider text,
// because provider error messages can echo the phone number.

export interface SmsMessage {
  /** `91XXXXXXXXXX`, already validated by phone.ts. */
  to: string;
  /** The code Supabase Auth generated. We deliver it; we never generate or store it. */
  otp: string;
  /** The hook's webhook-id, for correlating our log line with the provider's. */
  requestId: string;
}

export type SendResult =
  | { ok: true; providerRef: string | null }
  /** `retryable` true means a later attempt may succeed (timeout, 429, 5xx). */
  | { ok: false; retryable: boolean; code: string };

export interface SmsProvider {
  readonly name: "sandbox" | "msg91";
  send(message: SmsMessage): Promise<SendResult>;
}

export type LogFn = (entry: Record<string, unknown>) => void;
