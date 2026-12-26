import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import type { DeliveryModeOffer } from "./delivery-options";
import { w3dyn, wave3T } from "../wave3/wave3-t";

const MODE_KEY = {
  SELF: "modeSelf",
  PICKUP: "modePickup",
  HYPERLOCAL: "modeHyperlocal",
  COURIER: "modeCourier",
} as const;

/**
 * Every mode the shop offers to the visitor's pincode now, with its fee. Server-rendered, no script: it sits in the product page's
 * private pincode hole (the page itself stays cached). Says nothing about a date or a time; the final fee is the one checkout shows.
 */
export function DeliveryOptionsList({
  locale,
  pincode,
  offers,
}: {
  locale: Locale;
  pincode: string;
  offers: DeliveryModeOffer[];
}) {
  if (offers.length === 0) return null;
  const w3 = wave3T(locale);
  const money = (p: number) => formatPaise(p, locale);
  return (
    <div className="flex flex-col gap-1.5" data-testid="delivery-options">
      <h3 className="text-sm font-semibold">{w3("deliveryOptions.heading", { pincode })}</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {offers.map((o) => (
          <li key={o.mode} className="flex flex-wrap justify-between gap-x-3">
            <span>{w3dyn(w3, `deliveryOptions.${MODE_KEY[o.mode]}`)}</span>
            <span className="font-medium">
              {o.feePaise === 0
                ? w3("deliveryOptions.free")
                : w3("deliveryOptions.fee", { amount: money(o.feePaise) })}
              {o.mode === "SELF" && o.freeAbovePaise !== null && o.feePaise > 0 ? (
                <span className="block text-xs font-normal text-muted-foreground">
                  {w3("deliveryOptions.freeAbove", { amount: money(o.freeAbovePaise) })}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{w3("deliveryOptions.note")}</p>
    </div>
  );
}
