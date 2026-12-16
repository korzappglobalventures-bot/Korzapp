import { z } from "zod";
import { supabase } from "../../lib/supabase";
import {
  couponListSchema,
  couponSchema,
  deletedSchema,
  redemptionsSchema,
  type Coupon,
} from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "code_taken"). Network failures carry none. */
export class CouponsApiError extends Error {}

async function call<T>(name: string, args: Record<string, unknown>, parse: z.ZodType<T>) {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new CouponsApiError(error.message);
  return parse.parse(data);
}

// p_seller_id is null: the server picks the caller's only shop (it asks for a choice when the owner has several).
export const fetchCoupons = () =>
  call("seller_coupon_list", { p_seller_id: null, p_state: "all", p_limit: 100 }, couponListSchema);

export const fetchCoupon = (id: string) =>
  call("seller_coupon_get", { p_seller_id: null, p_id: id }, couponSchema);

export const fetchRedemptions = (id: string) =>
  call(
    "seller_coupon_redemptions",
    { p_seller_id: null, p_id: id, p_limit: 25 },
    redemptionsSchema,
  );

export const saveCoupon = (a: { id: string | null; version: number | null; input: object }) =>
  call(
    "seller_coupon_save",
    { p_seller_id: null, p_id: a.id, p_expected_version: a.version, p_input: a.input },
    couponSchema,
  );

type Move = "submit" | "withdraw" | "resume";
export const moveCoupon = (a: { id: string; version: number; action: Move }) =>
  call(
    `seller_coupon_${a.action}`,
    { p_seller_id: null, p_id: a.id, p_expected_version: a.version },
    couponSchema,
  );

export const stopCoupon = (a: {
  id: string;
  version: number;
  action: "pause" | "end";
  reason: string | null;
}) =>
  call(
    `seller_coupon_${a.action}`,
    { p_seller_id: null, p_id: a.id, p_expected_version: a.version, p_reason: a.reason },
    couponSchema,
  );

export const duplicateCoupon = (a: { id: string; code: string }): Promise<Coupon> =>
  call(
    "seller_coupon_duplicate",
    { p_seller_id: null, p_id: a.id, p_new_code: a.code },
    couponSchema,
  );

export const deleteCoupon = (a: { id: string; version: number }) =>
  call(
    "seller_coupon_delete_draft",
    { p_seller_id: null, p_id: a.id, p_expected_version: a.version },
    deletedSchema,
  );
