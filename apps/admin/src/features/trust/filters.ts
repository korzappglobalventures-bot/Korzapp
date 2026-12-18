// Filter state lives in the URL (docs/DESIGN.md section 2.4).

const STATUS_VALUES = ["all", "open", "flagged", "dismissed"] as const;
export type TrustStatusFilter = (typeof STATUS_VALUES)[number];
const TYPE_VALUES = ["cod_abuse", "return_abuse", "fake_review", "other"] as const;
export type TrustTypeFilter = (typeof TYPE_VALUES)[number];
export const TRUST_TYPES = TYPE_VALUES;
export const TRUST_STATUSES = STATUS_VALUES;

export type TrustSearch = { status?: TrustStatusFilter; type?: TrustTypeFilter };

export function parseTrustSearch(search: Record<string, unknown>): TrustSearch {
  const status = STATUS_VALUES.find((s) => s === search.status);
  const type = TYPE_VALUES.find((s) => s === search.type);
  return { ...(status && status !== "all" ? { status } : {}), ...(type ? { type } : {}) };
}
