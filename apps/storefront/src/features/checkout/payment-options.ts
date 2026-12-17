import "server-only";
import { callRpc, rec, str } from "../../lib/rpc";
import { mockPaymentsEnabled } from "./mock-payments";

/**
 * Which online payment the storefront offers right now: "razorpay" (the database's approved provider), "mock" (test mode, only when the
 * dev env flag is on AND the database still names the mock provider) or null (no online payment). The database decides; a failed read
 * means no online payment (fail closed). Prepaid stays refused server-side regardless of what this says.
 */
export type OnlineMode = "razorpay" | "mock" | null;

export async function onlinePaymentMode(): Promise<OnlineMode> {
  let provider = "mock";
  let open = true;
  try {
    const r = rec(await callRpc("payment_options"), "payment_options");
    provider = str(r["provider"], "provider");
    open = r["prepaid_open"] === true;
  } catch {
    return mockPaymentsEnabled() ? "mock" : null;
  }
  if (provider === "razorpay") return open ? "razorpay" : null;
  return mockPaymentsEnabled() ? "mock" : null;
}
