"use client";

import type { Locale } from "@korza/i18n";
import { Button } from "@korza/ui";
import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import {
  bookableSlots,
  effectiveMode,
  slotDays,
  type Choices,
  type DeliveryMode,
  type DeliveryOffer,
  type DeliveryView,
  type SellerChoice,
} from "./delivery";
import { WEEKDAYS } from "../seller-notices/pickup-hours";
import { formatSlotDay } from "./slot-format";

// Checkout step 2 (migration 0109): per shop, the delivery options the database offers for the chosen address.
// The recommended option is selected unless the customer switches. A shop that cannot deliver is named, with the
// reason in plain words and what to do. No fee and no promise date here (Part B / PRD 5.10).

export type DeliveryPanelProps = {
  locale: Locale;
  /** The shops in the cart, in cart order: id, display ordinal, item count (fallback name) and the existing fee line. */
  shops: { sellerId: string; ordinal: number; itemCount: number; feeText: string }[];
  delivery: DeliveryView | null;
  /** An answer for the picked address is being fetched. */
  checking: boolean;
  /** The last fetch failed. */
  failed: boolean;
  choices: Choices;
  onChoose: (sellerId: string, choice: SellerChoice) => void;
  onRetry: () => void;
  /** The "now" used to hide slots that already started; injectable for tests. Read after mount when absent. */
  now?: Date;
};

const noopSubscribe = () => () => {};
const minuteStamp = () => Math.floor(Date.now() / 60_000) * 60_000;
const serverStamp = () => 0;

function ShopOptions({
  locale,
  offer,
  shopName,
  choice,
  onChoose,
  pincode,
  now,
}: {
  locale: Locale;
  offer: DeliveryOffer;
  shopName: string;
  choice: SellerChoice | undefined;
  onChoose: (c: SellerChoice) => void;
  pincode: string;
  /** null until the clock is read in the browser (no Date at render, so the server render is stable). */
  now: Date | null;
}) {
  const t = useTranslations("checkout");
  const mode = effectiveMode(offer, choice);

  if (offer.recommended === null && offer.hyperlocal?.state === "quote_pending") {
    return (
      <p role="status" className="mt-2 text-sm text-muted-foreground">
        {t("checkout.delivery.riderChecking")}
      </p>
    );
  }
  if (offer.recommended === null) {
    return (
      <div role="alert" className="mt-2 rounded-md border border-destructive p-3 text-sm">
        <p className="font-medium">{t("checkout.delivery.none", { shop: shopName })}</p>
        <p>{t(`checkout.delivery.reason.${offer.reason ?? "no_delivery_set_up"}`, { pincode })}</p>
        <p className="mt-1">{t("checkout.delivery.noneHint")}</p>
      </div>
    );
  }

  const days = mode === "SELF" && now ? slotDays(offer) : [];
  const dayOptions = days
    .map((day) => ({ day, slots: now ? bookableSlots(offer, day, now) : [] }))
    .filter((d) => d.slots.length > 0);
  const slotValue = choice?.slot ? `${choice.slot.day}|${choice.slot.index}` : "";

  return (
    <fieldset className="mt-2 flex flex-col gap-1">
      <legend className="sr-only">{t("checkout.delivery.optionsFor", { shop: shopName })}</legend>
      {offer.offered.map((m: DeliveryMode) => (
        <div
          key={m}
          className="flex min-h-11 items-start gap-3 rounded-lg p-2 has-checked:bg-primary/5"
        >
          <input
            id={`delivery-${offer.sellerId}-${m}`}
            type="radio"
            name={`delivery-${offer.sellerId}`}
            value={m}
            checked={mode === m}
            onChange={() => onChoose({ mode: m })}
            className="mt-1 size-5 accent-primary"
          />
          <label htmlFor={`delivery-${offer.sellerId}-${m}`}>
            <span className="block font-medium">
              {t(`checkout.delivery.mode.${m}`)}
              {m === "HYPERLOCAL" && offer.hyperlocal?.etaMinutes != null
                ? ` · ${t("checkout.delivery.riderEta", { minutes: offer.hyperlocal.etaMinutes })}`
                : ""}
              {m === "COURIER" && offer.courier?.etaDays != null
                ? ` · ${t("checkout.delivery.courierEta", { days: offer.courier.etaDays })}`
                : ""}
              {m === offer.recommended ? (
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  ({t("checkout.delivery.recommended")})
                </span>
              ) : null}
            </span>
            <span className="block text-sm text-muted-foreground">
              {t(`checkout.delivery.modeHint.${m}`)}
            </span>
            {m === "PICKUP" && offer.pickupHours ? (
              <span className="block text-sm text-muted-foreground">
                {t("checkout.delivery.pickupHours")}{" "}
                {WEEKDAYS.filter((d) => offer.pickupHours?.[d])
                  .map((d) => `${t(`checkout.delivery.day.${d}`)}: ${offer.pickupHours?.[d]}`)
                  .join(" · ")}
              </span>
            ) : null}
          </label>
        </div>
      ))}
      {offer.selfReason ? (
        <p className="text-sm text-muted-foreground">
          {t(`checkout.delivery.selfReason.${offer.selfReason}`, { pincode })}
        </p>
      ) : null}
      {mode === "SELF" && dayOptions.length > 0 ? (
        <div className="mt-1 flex flex-col gap-1">
          <label htmlFor={`slot-${offer.sellerId}`} className="text-sm font-medium">
            {t("checkout.delivery.slotLabel")}
          </label>
          <select
            id={`slot-${offer.sellerId}`}
            value={slotValue}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return onChoose({ ...(choice?.mode ? { mode: choice.mode } : {}) });
              const [day, index] = v.split("|");
              onChoose({
                ...(choice?.mode ? { mode: choice.mode } : {}),
                slot: { day: day ?? "", index: Number(index) },
              });
            }}
            className="min-h-11 rounded-md border border-border bg-background px-3"
          >
            <option value="">{t("checkout.delivery.slotNone")}</option>
            {dayOptions.map(({ day, slots }) => (
              <optgroup key={day} label={formatSlotDay(day, locale)}>
                {slots.map((s) => (
                  <option key={s.index} value={`${day}|${s.index}`}>
                    {t("checkout.delivery.slotOption", { label: s.label, from: s.from, to: s.to })}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {offer.cutoffTime ? (
            <p className="text-sm text-muted-foreground">
              {t("checkout.delivery.cutoffNote", { time: offer.cutoffTime })}
            </p>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

export function DeliveryPanel({
  locale,
  shops,
  delivery,
  checking,
  failed,
  choices,
  onChoose,
  onRetry,
  now: nowProp,
}: DeliveryPanelProps) {
  const t = useTranslations("checkout");
  // The minute, read in the browser only (0 on the server), so the server render never touches the clock.
  const stamp = useSyncExternalStore(noopSubscribe, minuteStamp, serverStamp);
  const now = nowProp ?? (stamp ? new Date(stamp) : null);
  const ready = delivery !== null && !checking;
  return (
    <div className="flex flex-col gap-2">
      {failed && !checking ? (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm">
          <p>{t("checkout.delivery.loadFailed")}</p>
          <Button type="button" variant="outline" onClick={onRetry}>
            {t("checkout.delivery.retry")}
          </Button>
        </div>
      ) : !ready ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("checkout.delivery.checking")}
        </p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {shops.map((shop) => {
          const offer = ready
            ? delivery.sellers.find((o) => o.sellerId === shop.sellerId)
            : undefined;
          const name = offer?.sellerName || t("checkout.step2Shop", { n: shop.ordinal });
          return (
            <li key={shop.sellerId} className="rounded-xl border border-border p-3">
              <p className="font-medium">
                {name}
                <span className="font-normal text-muted-foreground">
                  {" · "}
                  {t("checkout.step2Items", { count: shop.itemCount })}
                </span>
              </p>
              {offer && delivery ? (
                <ShopOptions
                  locale={locale}
                  offer={offer}
                  shopName={name}
                  choice={choices[shop.sellerId]}
                  onChoose={(c) => onChoose(shop.sellerId, c)}
                  pincode={delivery.pincode}
                  now={now}
                />
              ) : null}
              <p className="mt-2 text-sm">{shop.feeText}</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
