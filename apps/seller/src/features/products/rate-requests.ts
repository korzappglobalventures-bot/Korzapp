import { z } from "zod";

/** A commission rate request as the server lists it (api.seller_rate_requests). */
export const RATE_REQUEST_STATUSES = ["pending", "approved", "rejected", "withdrawn"] as const;

export const rateRequestSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  product_id: z.string(),
  product_title: z.string().nullable().optional(),
  current_bps: z.number().int(),
  proposed_bps: z.number().int(),
  reason: z.string().nullable().optional(),
  status: z.string(),
  created_at: z.string(),
  decided_at: z.string().nullable().optional(),
  decision_reason: z.string().nullable().optional(),
});
export type RateRequest = z.infer<typeof rateRequestSchema>;

export const rateRequestsSchema = z.object({ items: z.array(rateRequestSchema) });

export const submitRateRequestSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  status: z.string(),
  current_bps: z.number().int().optional(),
  proposed_bps: z.number().int().optional(),
});

export const withdrawRateRequestSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  status: z.string(),
});

export const REASON_MIN = 3;
export const REASON_MAX = 500;
/** The page asks for the server's maximum so an older request is not hidden; the server caps at 100. */
export const RATE_REQUESTS_LIMIT = 100;

/** Keys under "sellerCommission.requestErrors". Raw server text and the guardrail numbers are never shown. */
export type RateRequestErrorKey =
  | "signIn"
  | "notFound"
  | "invalid"
  | "invalidState"
  | "requestPending"
  | "proposalPending"
  | "tooMany"
  | "notDecrease"
  | "noChange"
  | "outsideGuardrail"
  | "notAvailable"
  | "priceRequired"
  | "rateMissing"
  | "unknown";

export function mapRateRequestError(error: unknown): RateRequestErrorKey {
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "not_authenticated":
      return "signIn";
    case "not_found":
      return "notFound";
    case "invalid_input":
      return "invalid";
    case "invalid_state":
      return "invalidState";
    case "request_pending":
      return "requestPending";
    case "proposal_pending":
      return "proposalPending";
    case "too_many_requests":
      return "tooMany";
    case "not_a_decrease":
      return "notDecrease";
    case "no_change":
      return "noChange";
    case "rate_outside_guardrail":
      return "outsideGuardrail";
    case "guardrail_misconfigured":
      return "notAvailable";
    case "price_required":
      return "priceRequired";
    case "commission_rate_missing":
      return "rateMissing";
    default:
      return "unknown";
  }
}

/** The open (pending) request for a product, if any. */
export function pendingRequestFor(
  items: RateRequest[],
  productId: string,
): RateRequest | undefined {
  return items.find((r) => r.product_id === productId && r.status === "pending");
}

/** A date in India time, e.g. "1 Jan 2027". Returns the input text when it is not a date. */
export function formatDay(iso: string, locale: "en" | "hi"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(d);
}
