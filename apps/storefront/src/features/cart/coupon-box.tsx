"use client";

import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { Button, Field, Input } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import type { CouponActionState } from "./action-types";
import { couponAction } from "./coupon-actions";
import {
  errorMessageKeyForCoupon,
  reasonMessageKey,
  type CouponReason,
  type CouponView,
} from "./coupon";

/**
 * "Have a coupon code?" on the cart and checkout. Shows what the SERVER says about the coupon: the
 * applied discount, or a plain sentence for why a saved code does not apply. It never works out
 * eligibility or an amount itself. One polite live region carries every result, so a screen reader
 * hears it once; the text always names the state (nothing is colour only). Signed out, a code is only
 * saved and the box says so.
 */
export function CouponBox({
  locale,
  coupon,
  signedIn,
  action = couponAction,
}: {
  locale: Locale;
  coupon: CouponView | null;
  signedIn: boolean;
  /** Injected only by tests. */
  action?: (prev: CouponActionState, fd: FormData) => Promise<CouponActionState>;
}) {
  const t = useTranslations("checkout");
  const [state, submit, pending] = useActionState<CouponActionState, FormData>(action, {
    status: "idle",
  });
  const [open, setOpen] = useState(false);
  const money = (p: number) => formatPaise(p, locale);

  const showForm = coupon === null || coupon.auto;
  const error = state.status === "error" ? state : null;

  function errorText(e: Extract<CouponActionState, { status: "error" }>): string {
    // A min-order refusal without the amount falls back to the sentence that needs none.
    if (e.code === "coupon_min_order" && e.minOrderPaise === undefined)
      return t("coupon.reason.min_order_unknown");
    return t(errorMessageKeyForCoupon(e.code), {
      min: e.minOrderPaise === undefined ? "" : money(e.minOrderPaise),
    });
  }

  function couponText(c: CouponView): string {
    if (c.applied)
      return t(c.auto ? "coupon.appliedAuto" : "coupon.applied", {
        code: c.code,
        amount: money(c.discountPaise),
      });
    const reason: CouponReason = c.reason ?? "invalid";
    return t(reasonMessageKey(reason, c.minOrderPaise), {
      code: c.code,
      min: c.minOrderPaise === null ? "" : money(c.minOrderPaise),
    });
  }

  const message = error
    ? errorText(error)
    : coupon
      ? couponText(coupon)
      : state.status === "ok" && state.kind === "removed"
        ? t("coupon.removed")
        : null;

  return (
    <section aria-label={t("coupon.label")} className="flex flex-col gap-2 text-sm">
      {/* The one live region: always in the page, so a change of text is announced. */}
      <p aria-live="polite" role="status" className={message ? "font-medium" : "sr-only"}>
        {pending ? t("coupon.applying") : message}
      </p>

      {coupon && !coupon.auto ? (
        <form action={submit}>
          <input type="hidden" name="intent" value="remove" />
          <button
            type="submit"
            disabled={pending}
            aria-label={t("coupon.removeLabel", { code: coupon.code })}
            className="inline-flex min-h-11 items-center px-1 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
          >
            {t("coupon.remove")}
          </button>
        </form>
      ) : null}

      {!signedIn && coupon === null ? (
        <p className="text-muted-foreground">{t("coupon.signInHint")}</p>
      ) : null}

      {showForm ? (
        open ? (
          <form action={submit} className="flex flex-col gap-2">
            <input type="hidden" name="intent" value="apply" />
            <Field label={t("coupon.label")}>
              {(control) => (
                <div className="flex gap-2">
                  <Input
                    {...control}
                    name="code"
                    type="text"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={20}
                    required
                    className="uppercase"
                  />
                  <Button type="submit" variant="outline" loading={pending}>
                    {t("coupon.apply")}
                  </Button>
                </div>
              )}
            </Field>
          </form>
        ) : (
          <button
            type="button"
            aria-expanded={false}
            onClick={() => setOpen(true)}
            className="inline-flex min-h-11 items-center self-start px-1 font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("coupon.toggle")}
          </button>
        )
      ) : null}
    </section>
  );
}
