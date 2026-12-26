import type { Locale } from "@korza/i18n";
import { getCardDelivery } from "./card-delivery";
import { getDeliveryOptions } from "./delivery-options";
import { DeliveryOptionsList } from "./delivery-options-list";
import { deliveryFor } from "./delivery-state";
import { PincodeBox } from "./pincode-box";
import { readPincode } from "./pincode-server";
import { searchT } from "./search-t";

/**
 * "Does this shop deliver to me?" on the product page. It reads the visitor's own pincode (cookie, else the default address),
 * so it lives in its own <Suspense> hole and the product page itself stays cached and shared. The verdict is one seller's
 * state from api.delivery_availability (the same rule the cards and checkout use); a failed read shows the form and no verdict,
 * never a guess. It also lists the modes the shop offers to that pincode with their fees (api.product_delivery_options); the words never claim a date.
 */
export async function ProductPincode({
  locale,
  sellerId,
  returnTo,
  invalid,
}: {
  locale: Locale;
  sellerId: string;
  returnTo: string;
  invalid: boolean;
}) {
  const t = searchT(locale);
  const known = await readPincode();
  const state = known
    ? (await getCardDelivery(known.pincode, [sellerId])).get(sellerId)
    : undefined;
  const verdict = known && !invalid ? deliveryFor(t, state, known.pincode) : null;
  // the modes and fees the shop offers to this pincode (the same rule as checkout); a failed read lists nothing
  const offers = known && !invalid ? await getDeliveryOptions(sellerId, known.pincode) : [];
  return (
    <div className="flex flex-col gap-2">
      {verdict ? (
        <p
          role="status"
          className={
            verdict.tone === "ok"
              ? "text-sm font-medium text-success"
              : verdict.tone === "warn"
                ? "text-sm font-medium text-destructive"
                : "text-sm text-muted-foreground"
          }
        >
          {verdict.label}
        </p>
      ) : null}
      {known && !invalid ? (
        <DeliveryOptionsList locale={locale} pincode={known.pincode} offers={offers} />
      ) : null}
      <PincodeBox
        returnTo={returnTo}
        pincode={known}
        invalid={invalid}
        t={t}
        hint={t("pincode.hintProduct")}
      />
    </div>
  );
}
