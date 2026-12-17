import { supabase } from "../../lib/supabase";
import {
  abuseSignalsSchema,
  couponListSchema,
  couponSchema,
  redemptionsPageSchema,
  type AbuseSignals,
  type Coupon,
  type CouponList,
  type RedemptionsPage,
} from "./schema";

/** PostgREST errors carry the machine code in `message` and, for not_complete, the missing fields in `details`. */
export class CouponsApiError extends Error {
  constructor(
    message: string,
    readonly details: string = "",
  ) {
    super(message);
  }
}

const rpc = async (name: string, args?: Record<string, unknown>): Promise<unknown> => {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error)
    throw new CouponsApiError(error.message, (error as { details?: string }).details ?? "");
  return data;
};

/** UX only: the server checks every call. */
export async function holdsPermission(key: string): Promise<boolean> {
  const { data, error } = await supabase.schema("api").rpc("holds_permission", { p_key: key });
  return !error && data === true;
}

export async function fetchCoupons(state: string, search: string): Promise<CouponList> {
  return couponListSchema.parse(
    await rpc("coupon_list", { p_state: state, p_search: search.trim() || null, p_limit: 50 }),
  );
}

export async function fetchCoupon(id: string): Promise<Coupon> {
  return couponSchema.parse(await rpc("coupon_get", { p_id: id }));
}

export async function fetchRedemptions(id: string): Promise<RedemptionsPage> {
  return redemptionsPageSchema.parse(await rpc("coupon_redemptions", { p_id: id, p_limit: 25 }));
}

export async function saveCoupon(
  id: string | null,
  version: number | null,
  input: Record<string, unknown>,
): Promise<Coupon> {
  return couponSchema.parse(
    await rpc("coupon_save", { p_id: id, p_expected_version: version, p_input: input }),
  );
}

export type Transition = "activate" | "approve" | "reject" | "pause" | "resume" | "end";

export async function moveCoupon(
  kind: Transition,
  id: string,
  version: number,
  reason: string,
): Promise<Coupon> {
  const base = { p_id: id, p_expected_version: version };
  const args = kind === "activate" || kind === "approve" ? base : { ...base, p_reason: reason };
  return couponSchema.parse(await rpc(`coupon_${kind}`, args));
}

export async function duplicateCoupon(id: string, newCode: string): Promise<Coupon> {
  return couponSchema.parse(await rpc("coupon_duplicate", { p_id: id, p_new_code: newCode }));
}

export async function deleteDraft(id: string, version: number): Promise<void> {
  await rpc("coupon_delete_draft", { p_id: id, p_expected_version: version });
}

export async function fetchAbuseSignals(): Promise<AbuseSignals> {
  return abuseSignalsSchema.parse(await rpc("coupon_abuse_signals"));
}
