// recipient_hash for the send log: HMAC-SHA256 of the normalised contact with a secret pepper. The log never holds the contact itself, and without
// the pepper the hash cannot be reversed by trying phone numbers. Dev fallback is a fixed value; production must set NOTIFY_HASH_PEPPER (config.ts).
import { createHmac } from "node:crypto";

const DEV_PEPPER = "korza-dev-only-notify-pepper";

export function recipientHash(
  kind: "phone" | "email",
  value: string,
  pepper: string | undefined,
): Buffer {
  const normalised = kind === "phone" ? value.replace(/[^\d+]/g, "") : value.trim().toLowerCase();
  return createHmac("sha256", pepper ?? DEV_PEPPER)
    .update(`${kind}:${normalised}`)
    .digest();
}
