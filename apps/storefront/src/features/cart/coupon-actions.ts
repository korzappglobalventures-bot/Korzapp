"use server";

// The coupon box. Signed in: api.apply_coupon / remove_coupon. Signed out: the code is only SAVED on the
// guest cart (api.guest_set_coupon / guest_remove_coupon) and applies after sign-in. The browser sends the
// code and nothing else; the server decides whether it applies and how much it takes off.
import { refresh } from "next/cache";
import { callRpc, num, rec, RpcError } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import type { CouponActionState } from "./action-types";
import { normaliseCouponCode, parseMinOrderDetail } from "./coupon";
import { ensureGuestToken, readGuestToken } from "./guest";

const seqNow = () => Date.now();

function fail(e: unknown): CouponActionState {
  if (e instanceof RpcError) {
    const min = e.code === "coupon_min_order" ? parseMinOrderDetail(e.detail) : null;
    return {
      status: "error",
      code: e.code,
      ...(min === null ? {} : { minOrderPaise: min }),
      seq: seqNow(),
    };
  }
  return { status: "error", code: "network", seq: seqNow() };
}

export async function couponAction(
  _prev: CouponActionState,
  formData: FormData,
): Promise<CouponActionState> {
  const intent = formData.get("intent");
  if (intent !== "apply" && intent !== "remove")
    return { status: "error", code: "invalid_input", seq: seqNow() };

  let signedIn: boolean;
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    signedIn = !!data?.claims;
  } catch (e) {
    return fail(e);
  }

  try {
    if (intent === "remove") {
      if (signedIn) await callRpc("remove_coupon");
      else {
        const token = await readGuestToken();
        if (token) await callRpc("guest_remove_coupon", { p_token: token });
      }
      refresh();
      return { status: "ok", kind: "removed", code: "", discountPaise: 0, seq: seqNow() };
    }

    // Anything that cannot be a code never reaches the database; the customer sees the same sentence.
    const code = normaliseCouponCode(formData.get("code"));
    if (code === null) return { status: "error", code: "coupon_invalid", seq: seqNow() };

    if (!signedIn) {
      const res = rec(
        await callRpc("guest_set_coupon", { p_token: await ensureGuestToken(), p_code: code }),
        "guest_set_coupon response",
      );
      if (res["saved"] !== true) return { status: "error", code: "network", seq: seqNow() };
      refresh();
      return { status: "ok", kind: "saved", code, discountPaise: 0, seq: seqNow() };
    }

    const res = rec(await callRpc("apply_coupon", { p_code: code }), "apply_coupon response");
    if (res["applied"] !== true) {
      // The server RETURNS a refusal (so that the try is remembered for the rate limit); say which one.
      const err = typeof res["error"] === "string" ? res["error"] : "coupon_invalid";
      const min =
        err === "coupon_min_order" && typeof res["min_order_paise"] === "number"
          ? res["min_order_paise"]
          : null;
      return {
        status: "error",
        code: err,
        ...(min === null ? {} : { minOrderPaise: min }),
        seq: seqNow(),
      };
    }
    refresh();
    return {
      status: "ok",
      kind: "applied",
      code: typeof res["code"] === "string" ? res["code"] : code,
      discountPaise: num(res["discount_paise"] ?? 0, "discount_paise"),
      seq: seqNow(),
    };
  } catch (e) {
    return fail(e);
  }
}
