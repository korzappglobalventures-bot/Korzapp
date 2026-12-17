// Read-only Razorpay calls for linked accounts (RAZORPAY-PLAN S4): the status poll. Creating accounts is NOT here: it happens only in the Edge Function
// razorpay-link-seller, where the PAN and bank number are decrypted. This class holds no secret value except the API key pair it was built with.
// Field names are [UNVERIFIED] (no sandbox call has ever been made): activation_status and requirements[].field_reference / reason_code.
import { RazorpayApiError, RazorpayHttp, type RazorpayClientOptions } from "./razorpay-http.js";

export type LinkedState =
  "under_review" | "needs_clarification" | "activated" | "suspended" | "rejected";

export interface LinkedProductStatus {
  /** null when the provider answered a status we do not know: the poller leaves the state alone. */
  state: LinkedState | null;
  requirements: { field: string; code: string }[];
}

/** Provider activation_status -> our state. Same table as supabase/functions/razorpay-link-seller/payload.ts mapActivation (kept in step by a test). */
export function mapActivation(status: unknown): LinkedState | null {
  switch (status) {
    case "requested":
    case "under_review":
      return "under_review";
    case "needs_clarification":
    case "activated":
    case "suspended":
    case "rejected":
      return status;
    default:
      return null;
  }
}

/** Field and reason codes only: never provider text, never a url. */
export function requirementCodes(product: unknown): { field: string; code: string }[] {
  const list = (product as { requirements?: unknown } | null)?.requirements;
  if (!Array.isArray(list)) return [];
  const out: { field: string; code: string }[] = [];
  for (const x of list.slice(0, 20)) {
    const f = (x as { field_reference?: unknown } | null)?.field_reference;
    const c = (x as { reason_code?: unknown } | null)?.reason_code;
    if (typeof f === "string" && typeof c === "string") out.push({ field: f, code: c });
  }
  return out;
}

export class RazorpayLinkedAccounts {
  private readonly http: RazorpayHttp;
  constructor(client: RazorpayClientOptions) {
    this.http = new RazorpayHttp(client);
  }

  /** GET /v2/accounts/{account}/products/{product}. A 404 means the provider does not know it (returned as null state, requirements empty). */
  async fetchProductStatus(accountId: string, productId: string): Promise<LinkedProductStatus> {
    if (!/^[A-Za-z0-9_]{3,64}$/.test(accountId) || !/^[A-Za-z0-9_]{3,64}$/.test(productId))
      throw new Error("bad provider id");
    try {
      const p = await this.http.request<unknown>(
        "GET",
        `/v2/accounts/${accountId}/products/${productId}`,
      );
      return {
        state: mapActivation((p as { activation_status?: unknown } | null)?.activation_status),
        requirements: requirementCodes(p),
      };
    } catch (e) {
      if (e instanceof RazorpayApiError && e.status === 404)
        return { state: null, requirements: [] };
      throw e;
    }
  }
}
