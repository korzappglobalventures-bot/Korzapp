// Notification provider adapter (docs/05-system-design.md section 30, docs/DBSCHEMA.md 22.1). Nothing here knows a real vendor: the MSG91 / WhatsApp
// adapters implement this later, once DLT (PHASES P0-5) and the keys exist. The same idea as payments/adapters/provider.ts.
//
// Rules for every adapter:
//   * `idempotencyKey` is stable per job (job-<id>): a retry after a crash must not send a second message when the vendor honours it.
//   * An adapter never throws for a vendor answer; it returns a result. A throw is treated as a transient failure by the dispatcher.
//   * An adapter never logs the recipient or the body. Use maskRecipient for any log line.

export type Channel = "sms" | "whatsapp" | "email";

export interface SendInput {
  jobId: number;
  channel: Channel;
  /** The raw contact (E.164 phone or email). Lives only for this call. */
  to: string;
  recipientKind: "phone" | "email";
  /** The rendered text, already escaped by renderTemplate. */
  text: string;
  templateKey: string;
  locale: "en" | "hi";
  /** DLT / WhatsApp ids from the approved template row; null for a draft (sandbox only). */
  dltTemplateId: string | null;
  providerTemplateId: string | null;
  idempotencyKey: string;
}

export type SendResult =
  | { ok: true; providerMessageId: string; costMicroInr: number }
  | { ok: false; retryable: boolean; code: string };

export interface ProviderAdapter {
  readonly name: string;
  /** true only for an adapter that really delivers to a person. The sandbox is false: it never marks a complainant's copy as sent. */
  readonly real: boolean;
  send(input: SendInput): Promise<SendResult>;
}

/** A phone keeps only its last two digits; an email keeps the first character and the domain's first character. */
export function maskRecipient(kind: "phone" | "email", value: string): string {
  if (kind === "phone") {
    const digits = value.replace(/\D/g, "");
    return digits.length <= 2
      ? "**"
      : `${"*".repeat(Math.min(digits.length - 2, 10))}${digits.slice(-2)}`;
  }
  const at = value.lastIndexOf("@");
  if (at < 1) return "***";
  return `${value[0]}***@${value[at + 1] ?? ""}***`;
}

/** Failure codes are stored as ^[a-z0-9_]{1,40}$; anything else becomes `unknown`. */
export function safeFailureCode(code: string | undefined | null): string {
  return code && /^[a-z0-9_]{1,40}$/.test(code) ? code : "unknown";
}
