"use client";

import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { Button, Card } from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { ActionMessage } from "../cart/action-message";
import type { PlaceOrderState } from "../cart/action-types";
import { CouponBox } from "../cart/coupon-box";
import { errorMessageKey } from "../cart/errors";
import type { CartView } from "../cart/types";
import { localePath } from "../catalog/paths";
import { placeOrder } from "./actions";
import { AddressSection } from "./address-section";
import type { AddressItem } from "./address-types";
import { BuyNowNote } from "./buy-now-note";
import {
  blockedOffers,
  checkoutSwitchedOff,
  codSwitchedOff,
  prepaidShopBlocked,
  riderChosen,
  riderQuotePending,
  deliveryPayload,
  shopFee,
  totalFee,
  reconcileChoices,
  type Choices,
  type DeliveryView,
  type SellerChoice,
} from "./delivery";
import { previewDelivery, requestRiderQuote } from "./delivery-actions";
import { DeliveryPanel } from "./delivery-panel";

/** Failures that mean the delivery answer on screen is out of date: fetch it again. */
const DELIVERY_ERRORS = new Set([
  "delivery_mode_unavailable",
  "delivery_choice_invalid",
  "delivery_slot_invalid",
]);

function StepHeading({ n, id, children }: { n: number; id: string; children: string }) {
  return (
    <h2 id={id} className="flex items-center gap-3 text-lg font-semibold">
      <span
        aria-hidden="true"
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm text-primary-foreground"
      >
        {n}
      </span>
      {children}
    </h2>
  );
}

export function CheckoutClient({
  locale,
  cart,
  addresses,
  mockPayments = false,
  razorpay = false,
  initialDelivery = null,
  cancelFeeDebtPaise = 0,
}: {
  locale: Locale;
  cart: CartView;
  addresses: AddressItem[];
  /** Server env PAYMENTS_MOCK_ENABLED=1: also offer "Pay online (test mode)". Cash on delivery stays the default. */
  mockPayments?: boolean;
  /** Real online payment through Razorpay (the database names it as the provider). */
  razorpay?: boolean;
  /** The delivery answer for the address the page picked first (migration 0109); null when it could not be read. */
  initialDelivery?: DeliveryView | null;
  /** An unpaid repeat-cancellation fee the database adds to the cash of a cash-on-delivery order (0297). */
  cancelFeeDebtPaise?: number;
}) {
  const t = useTranslations("checkout");
  const [state, formAction, pending] = useActionState<PlaceOrderState, FormData>(placeOrder, {
    status: "idle",
  });

  // The total the customer has seen and agreed to. After a price_changed failure the live total
  // becomes the new expectation, so the next press of the button is the re-confirmation.
  // A coupon that stopped applying between the preview and the order is handled like a price change: the live
  // total (re-read by the action) becomes the new expectation and the next press re-confirms.
  const priceChanged =
    state.status === "error" &&
    (state.code === "price_changed" || state.code === "coupon_unavailable");

  // Payment method. COD is the default and the only option unless the mock provider is switched on.
  const [payment, setPayment] = useState<"cod" | "prepaid">("cod");
  // A customised item is prepaid only (PRD 5.3): cash on delivery is switched off for the whole order.
  const hasCustomised = cart.groups.some((g) => g.lines.some((l) => l.customisation.length > 0));
  // A product the seller switched COD off for (migration 0287): cash on delivery is switched off for the whole order,
  // the same rule as a customised item. Computed from the cart itself, so it shows before the server is even asked.
  const codBlockedLines = cart.groups.flatMap((g) => g.lines).filter((l) => !l.codAllowed);
  const codBlockedByProduct = codBlockedLines.length > 0;
  const codBlockedProductNames = Array.from(new Set(codBlockedLines.map((l) => l.title)));
  // Staff switches (migration 0120): read from the delivery answer below; place_order enforces them whatever this page shows.

  // The chosen address: the customer's pick if it still exists, else the default, else the first.
  const [picked, setPicked] = useState<string | null>(null);
  const addressId =
    addresses.find((a) => a.addressId === picked)?.addressId ??
    addresses.find((a) => a.isDefault)?.addressId ??
    addresses[0]?.addressId ??
    null;

  // Delivery options per shop for the picked address (migration 0109). Re-fetched whenever the address (or its PIN
  // code) changes; a mode or slot that is no longer offered is dropped. place_order re-checks all of it anyway.
  const pickedPincode = addresses.find((a) => a.addressId === addressId)?.pincode ?? null;
  const [delivery, setDelivery] = useState<DeliveryView | null>(initialDelivery);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [choices, setChoices] = useState<Choices>({});
  const current =
    delivery && delivery.addressId === addressId && delivery.pincode === pickedPincode
      ? delivery
      : null;
  const checking = addressId !== null && current === null && failedFor !== addressId;
  useEffect(() => {
    if (!addressId || current || failedFor === addressId) return;
    let live = true;
    void previewDelivery(addressId).then((r) => {
      if (!live) return;
      if (r.status === "ok" && r.delivery) {
        setDelivery(r.delivery);
        setChoices((c) => reconcileChoices(c, r.delivery));
      } else {
        setFailedFor(addressId);
      }
    });
    return () => {
      live = false;
    };
  }, [addressId, current, failedFor]);
  // Rider delivery (migration 0173): a quote is fetched by the worker. While one is pending, ask for it once and read the options again every 3 seconds, at most 8 times.
  const quotePending = riderQuotePending(current);
  useEffect(() => {
    if (!addressId || !quotePending) return;
    let live = true;
    let n = 0;
    void requestRiderQuote(addressId);
    const timer = setInterval(() => {
      n += 1;
      if (n > 8) return clearInterval(timer);
      void previewDelivery(addressId).then((r) => {
        if (live && r.status === "ok" && r.delivery) {
          setDelivery(r.delivery);
          setChoices((c) => reconcileChoices(c, r.delivery));
        }
      });
    }, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [addressId, quotePending]);
  // After a delivery refusal from place_order, read the options again.
  const errorSeq = state.status === "error" && DELIVERY_ERRORS.has(state.code) ? state.seq : 0;
  const seenErrorSeq = useRef(0);
  useEffect(() => {
    if (errorSeq !== 0 && errorSeq !== seenErrorSeq.current) {
      seenErrorSeq.current = errorSeq;
      setDelivery(null);
    }
  }, [errorSeq]);
  const blocked = blockedOffers(current).length > 0;
  const cannotDeliver = addressId !== null && (current === null || blocked);
  const codOff = codSwitchedOff(current) || riderChosen(current, choices);
  const closed = checkoutSwitchedOff(current);
  const onlineAvailable = mockPayments || razorpay;
  // 0197: a shop that has no approved linked account cannot take online payment yet. The option stays visible, disabled, and names the shop.
  const prepaidShopOff = prepaidShopBlocked(current);
  const onlineUsable = onlineAvailable && !prepaidShopOff;
  const online =
    onlineUsable && (payment === "prepaid" || hasCustomised || codBlockedByProduct || codOff);
  const cannotPay = (hasCustomised || codBlockedByProduct || codOff) && !onlineUsable;
  // The delivery fee the database will charge for these choices (migration 0118). The cart's own fee line is 0.
  const chosenFee = totalFee(current, choices);
  const orderTotal = cart.totalPaise + chosenFee;
  const feeOf = (sellerId: string) => {
    const offer = current?.sellers.find((o) => o.sellerId === sellerId);
    return offer ? shopFee(offer, choices[sellerId]) : 0;
  };
  const expected =
    priceChanged && state.status === "error" && state.newTotalPaise !== undefined
      ? state.newTotalPaise
      : orderTotal;
  const payload = deliveryPayload(choices, current);
  const payloadJson = payload ? JSON.stringify(payload) : "";
  function choose(sellerId: string, choice: SellerChoice) {
    setChoices((c) => {
      const next = { ...c };
      if (choice.mode || choice.slot) next[sellerId] = choice;
      else delete next[sellerId];
      return next;
    });
  }

  // ONE idempotency key per checkout attempt, per expected total, per address and per delivery choice. Double clicks and retries
  // after a lost response re-send the SAME key; a new total (price_changed) is a new attempt.
  const attempt = useRef<{
    total: number;
    addressId: string;
    payment: string;
    delivery: string;
    key: string;
  } | null>(null);
  function submit(fd: FormData) {
    if (!addressId) return; // the button is disabled without an address; this guards Enter-key submits
    if (
      !attempt.current ||
      attempt.current.total !== expected ||
      attempt.current.addressId !== addressId ||
      attempt.current.payment !== (online ? "prepaid" : "cod") ||
      attempt.current.delivery !== payloadJson
    ) {
      attempt.current = {
        total: expected,
        addressId,
        payment: online ? "prepaid" : "cod",
        delivery: payloadJson,
        key: crypto.randomUUID(),
      };
    }
    fd.set("key", attempt.current.key);
    fd.set("payment", online ? "prepaid" : "cod");
    fd.set("expectedTotal", String(expected));
    fd.set("addressId", addressId);
    if (payloadJson) fd.set("delivery", payloadJson);
    formAction(fd);
  }

  const money = (p: number) => formatPaise(p, locale);
  // Why Place order is disabled, in the order the button's aria-describedby picks it (shown in the phone bar).
  const disabledReason = !addressId
    ? t("checkout.needAddress")
    : closed
      ? t("checkout.closed")
      : cannotPay
        ? hasCustomised
          ? t("checkout.customisedNoOnline")
          : codBlockedByProduct
            ? t("checkout.codOffProductNoOnline", { products: codBlockedProductNames.join(", ") })
            : prepaidShopOff
              ? t("checkout.codOffOnlineShopOff")
              : t("checkout.codOffNoOnline")
        : cannotDeliver
          ? blocked
            ? t("checkout.delivery.blocked")
            : null
          : null;

  // One definition, drawn in two places: inside the review step from 1024 px, and in the phone bottom bar below that.
  // Exactly one copy is displayed at any width (the other is display:none), and both submit the same form by id.
  const placeButton = (className: string) => (
    <Button
      type="submit"
      form="checkout-form"
      size="lg"
      block
      loading={pending}
      disabled={!addressId || cannotPay || cannotDeliver || closed}
      aria-describedby={
        !addressId
          ? "place-needs-address"
          : closed
            ? "place-closed"
            : cannotPay
              ? "place-needs-online"
              : blocked
                ? "place-needs-delivery"
                : undefined
      }
      className={className}
    >
      {pending
        ? online
          ? t("checkout.placingAndPay")
          : t("checkout.placing")
        : priceChanged
          ? t("checkout.confirmPlace")
          : online
            ? t("checkout.placeAndPay")
            : t("checkout.place")}
    </Button>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      {/* Full price break-up from the first screen (docs/DESIGN.md 2.1, 6.2). First on mobile. */}
      <aside
        aria-labelledby="breakup-heading"
        className="order-first h-fit lg:order-last lg:sticky lg:top-20"
      >
        <Card className="flex flex-col gap-3 rounded-2xl p-4">
          <h2 id="breakup-heading" className="text-lg font-semibold">
            {t("cart.summaryHeading")}
          </h2>
          {/* One row per line so a long note never squeezes the labels (the old two-column grid wrapped "Delivery fee"). */}
          <dl className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt>{t("checkout.items")}</dt>
              <dd className="tabular-nums">{money(cart.subtotalPaise)}</dd>
            </div>
            {cart.discountPaise > 0 && cart.coupon ? (
              <div className="flex justify-between gap-4 text-success">
                <dt>{t("coupon.line", { code: cart.coupon.code })}</dt>
                <dd className="tabular-nums">
                  {"\u2212"}
                  {money(cart.discountPaise)}
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4">
              <dt>{t("checkout.deliveryFee")}</dt>
              <dd className="tabular-nums">{money(cart.deliveryFeePaise + chosenFee)}</dd>
            </div>
            {online ? null : (
              <div className="flex justify-between gap-4">
                <dt>{t("checkout.codFee")}</dt>
                <dd className="tabular-nums">{money(cart.codFeePaise)}</dd>
              </div>
            )}
            <div className="flex flex-col gap-0.5">
              <dt>{t("checkout.taxes")}</dt>
              {/* PLACEHOLDER [VERIFY - CA]: tax_mode is 'placeholder_no_gst'. Do NOT print
                  "inclusive of GST" until the CA confirms the tax treatment. */}
              <dd className="text-xs text-muted-foreground">{t("checkout.taxesNote")}</dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-border pt-2 text-base font-bold">
              <dt>{t("checkout.total")}</dt>
              <dd className="tabular-nums">{money(orderTotal)}</dd>
            </div>
          </dl>
          {cart.discountPaise > 0 ? (
            <p className="text-sm font-medium">
              {t("coupon.youSave", { amount: money(cart.discountPaise) })}
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {online ? t("checkout.totalNoteOnline") : t("checkout.totalNote")}
          </p>
          {!online && cancelFeeDebtPaise > 0 ? (
            <p className="text-sm font-medium">
              {t("checkout.cancelFeeDebt", { amount: money(cancelFeeDebtPaise) })}
            </p>
          ) : null}
          <CouponBox locale={locale} coupon={cart.coupon} signedIn />
        </Card>
      </aside>

      <div className="flex flex-col gap-6">
        <BuyNowNote lineCount={cart.lineCount} />
        <section aria-labelledby="step-address" className="flex flex-col gap-2">
          <StepHeading n={1} id="step-address">
            {t("checkout.step1")}
          </StepHeading>
          <p className="max-w-prose text-sm text-muted-foreground">{t("checkout.step1Note")}</p>
          <AddressSection
            locale={locale}
            addresses={addresses}
            selectedId={addressId}
            onSelect={setPicked}
          />
        </section>

        <section aria-labelledby="step-delivery" className="flex flex-col gap-2">
          <StepHeading n={2} id="step-delivery">
            {t("checkout.step2")}
          </StepHeading>
          <DeliveryPanel
            locale={locale}
            shops={cart.groups.map((g, i) => ({
              sellerId: g.sellerId,
              ordinal: i + 1,
              itemCount: g.lines.reduce((n, l) => n + l.qty, 0),
              feeText: t("checkout.step2Fee", {
                fee: money(g.deliveryFeePaise + feeOf(g.sellerId)),
              }),
            }))}
            delivery={current}
            checking={checking}
            failed={addressId !== null && failedFor === addressId && current === null}
            choices={choices}
            onChoose={choose}
            onRetry={() => setFailedFor(null)}
          />
          <p className="max-w-prose text-sm text-muted-foreground">{t("checkout.step2Note")}</p>
        </section>

        <section aria-labelledby="step-payment" className="flex flex-col gap-2">
          <StepHeading n={3} id="step-payment">
            {t("checkout.step3")}
          </StepHeading>
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">{t("checkout.step3")}</legend>
            <div className="flex min-h-11 items-start gap-3 rounded-xl border border-border p-3 has-checked:border-primary has-checked:bg-primary/5">
              <input
                id="pay-cod"
                type="radio"
                name="payment-choice"
                value="cod"
                checked={!online}
                disabled={hasCustomised || codBlockedByProduct || codOff}
                onChange={() => setPayment("cod")}
                className="mt-1 size-5 accent-primary"
              />
              <label htmlFor="pay-cod">
                <span className="block font-medium">{t("checkout.step3Cod")}</span>
                <span className="block text-sm text-muted-foreground">
                  {hasCustomised
                    ? t("checkout.step3CodCustomised")
                    : codBlockedByProduct
                      ? t("checkout.step3CodBlockedProduct", {
                          products: codBlockedProductNames.join(", "),
                        })
                      : codOff
                        ? current?.switches?.codAvailable === false
                          ? t("checkout.codOffAll")
                          : t("checkout.codOffShops", {
                              shops: (current?.switches?.codBlockedShops ?? []).join(", "),
                            })
                        : t("checkout.step3CodHint")}
                </span>
              </label>
            </div>
            {onlineAvailable ? (
              <div className="flex min-h-11 items-start gap-3 rounded-xl border border-border p-3 has-checked:border-primary has-checked:bg-primary/5">
                <input
                  id="pay-online"
                  type="radio"
                  name="payment-choice"
                  value="prepaid"
                  checked={online}
                  disabled={prepaidShopOff}
                  onChange={() => setPayment("prepaid")}
                  className="mt-1 size-5 accent-primary"
                />
                <label htmlFor="pay-online">
                  <span className="block font-medium">{t("checkout.step3Online")}</span>
                  <span className="block text-sm text-muted-foreground">
                    {prepaidShopOff
                      ? t("checkout.onlineOffShops", {
                          shops: (current?.switches?.prepaidBlockedShops ?? []).join(", "),
                        })
                      : t("checkout.step3OnlineHint")}
                  </span>
                </label>
              </div>
            ) : null}
          </fieldset>
          {cannotPay ? (
            <p id="place-needs-online" className="text-sm font-medium">
              {hasCustomised
                ? t("checkout.customisedNoOnline")
                : codBlockedByProduct
                  ? t("checkout.codOffProductNoOnline", {
                      products: codBlockedProductNames.join(", "),
                    })
                  : prepaidShopOff
                    ? t("checkout.codOffOnlineShopOff")
                    : t("checkout.codOffNoOnline")}
            </p>
          ) : null}
          {closed ? (
            <p id="place-closed" className="text-sm font-medium">
              {t("checkout.closed")}
            </p>
          ) : null}
          {razorpay ? null : mockPayments ? (
            <p className="text-sm font-medium">{t("checkout.step3TestNotice")}</p>
          ) : (
            <p className="max-w-prose text-sm text-muted-foreground">{t("checkout.step3Soon")}</p>
          )}
        </section>

        <form
          id="checkout-form"
          action={submit}
          aria-labelledby="step-review"
          className="flex flex-col gap-3"
        >
          <input type="hidden" name="locale" value={locale} />
          <StepHeading n={4} id="step-review">
            {t("checkout.step4")}
          </StepHeading>
          {cart.groups.map((g, i) => (
            <div key={g.sellerId} className="rounded-xl border border-border p-3">
              <p className="mb-1 font-medium">
                {g.sellerName ||
                  current?.sellers.find((o) => o.sellerId === g.sellerId)?.sellerName ||
                  t("checkout.step2Shop", { n: i + 1 })}
              </p>
              <ul className="divide-y divide-border">
                {g.lines.map((l) => (
                  <li key={l.itemId} className="flex justify-between gap-3 py-2 text-sm">
                    <span>
                      {l.title} <span className="text-muted-foreground">× {l.qty}</span>
                      {l.customisation.map((c) => (
                        <span key={c.code} className="block text-muted-foreground">
                          {c.label}: {c.valueLabel}
                        </span>
                      ))}
                    </span>
                    <span className="tabular-nums">
                      {l.lineTotalPaise === null ? "" : money(l.lineTotalPaise)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {/* Beside the wide-screen button only: on a phone the bottom bar already carries the total (it was shown three times). */}
          <p className="hidden justify-between text-base font-semibold lg:flex">
            <span>{t("checkout.total")}</span>
            <span className="tabular-nums">{money(expected)}</span>
          </p>
          {online ? (
            <p className="text-sm">
              {t("checkout.reviewPayOnline")} {t("checkout.step3TestNotice")}
            </p>
          ) : null}

          {/* Result of the last attempt: inline, stays on screen, focused when it is an error. */}
          {state.status === "error" ? (
            <ActionMessage key={state.seq} variant="error">
              <p className="font-medium">
                {state.orderId ? t("checkout.errorHeadingPartial") : t("checkout.errorHeading")}
              </p>
              <p>{t(errorMessageKey(state.code))}</p>
              {priceChanged && state.newTotalPaise !== undefined ? (
                <p className="mt-1 font-medium">
                  {t("checkout.priceChangedTotal", { total: money(state.newTotalPaise) })}
                </p>
              ) : null}
              {state.orderId ? (
                <p className="mt-1">
                  <Link
                    href={localePath(locale, `/orders/${state.orderId}`)}
                    className="font-medium underline underline-offset-4"
                  >
                    {t("checkout.viewOrder")}
                  </Link>
                </p>
              ) : null}
            </ActionMessage>
          ) : null}

          {addressId ? null : (
            <p id="place-needs-address" className="text-sm text-muted-foreground">
              {t("checkout.needAddress")}
            </p>
          )}
          {blocked ? (
            <p id="place-needs-delivery" className="text-sm font-medium">
              {t("checkout.delivery.blocked")}
            </p>
          ) : null}
          {placeButton("hidden lg:inline-flex")}
          <Link
            href={localePath(locale, "/cart")}
            className="inline-flex min-h-11 items-center self-start underline underline-offset-4"
          >
            {t("checkout.backToCart")}
          </Link>
        </form>
      </div>

      {/* Phone and tablet: the total and Place order stay in reach while the steps scroll. The page reserves the bar's height
          under the footer (data-buy-bar, globals.css), so no spacer is needed. When Place order cannot be pressed, the reason
          sits right above it (the same words as in the review step, which the button's aria-describedby already reads). */}
      <div
        data-buy-bar="lg"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        <div className="mx-auto flex max-w-6xl flex-col gap-2">
          {disabledReason ? (
            <p aria-hidden="true" className="text-sm font-medium">
              {disabledReason}
            </p>
          ) : null}
          <div className="flex items-center gap-3">
            <p className="flex flex-col">
              <span className="text-xs text-muted-foreground">{t("checkout.total")}</span>
              <span className="text-lg font-bold tabular-nums">{money(expected)}</span>
            </p>
            <div className="flex-1">{placeButton("")}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
