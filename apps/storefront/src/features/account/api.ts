import "server-only";
import { arr, bool, callRpc, num, optStr, rec, str } from "../../lib/rpc";
import {
  CONSENT_PURPOSES,
  type ConsentItem,
  type ConsentPurpose,
  type ErasureView,
  type ExportItem,
  type ExportsView,
  type Profile,
} from "./types";

// Reads for the account pages. Every call runs as the signed-in customer (the identity comes from the token, never from a
// parameter) and is never cached: it is personal data.

export async function getMyProfile(): Promise<Profile> {
  const o = rec(await callRpc("get_my_profile"), "profile");
  return {
    displayName: optStr(o["display_name"], "display_name"),
    email: optStr(o["email"], "email"),
    phoneE164: optStr(o["phone_e164"], "phone_e164"),
  };
}

export async function getMyConsents(): Promise<ConsentItem[]> {
  const o = rec(await callRpc("get_my_consents"), "consents");
  return arr(o["items"], "consents.items").flatMap((raw) => {
    const c = rec(raw, "consent");
    const purpose = str(c["purpose"], "purpose");
    if (!(CONSENT_PURPOSES as readonly string[]).includes(purpose)) return [];
    return [{ purpose: purpose as ConsentPurpose, granted: bool(c["granted"], "granted") }];
  });
}

export async function getMyExports(): Promise<ExportsView> {
  const o = rec(await callRpc("my_data_exports"), "exports");
  return {
    minIntervalHours: num(o["min_interval_hours"], "min_interval_hours"),
    retentionDays: num(o["retention_days"], "retention_days"),
    items: arr(o["items"], "exports.items").map((raw): ExportItem => {
      const x = rec(raw, "export");
      return {
        requestId: str(x["request_id"], "request_id"),
        status: str(x["status"], "status") as ExportItem["status"],
        requestedAt: str(x["requested_at"], "requested_at"),
        expiresAt: optStr(x["expires_at"], "expires_at"),
        canDownload: bool(x["can_download"], "can_download"),
      };
    }),
  };
}

export async function getMyErasure(): Promise<ErasureView> {
  const o = rec(await callRpc("my_erasure_status"), "erasure");
  const r = o["request"];
  return {
    coolingOffDays: num(o["cooling_off_days"], "cooling_off_days"),
    request:
      r == null
        ? null
        : (() => {
            const q = rec(r, "erasure.request");
            return {
              requestId: str(q["request_id"], "request_id"),
              status: str(q["status"], "status") as NonNullable<ErasureView["request"]>["status"],
              dueAt: str(q["due_at"], "due_at"),
              waitingFor: arr(q["waiting_for"], "waiting_for").map((w) => str(w, "reason")),
            };
          })(),
  };
}
