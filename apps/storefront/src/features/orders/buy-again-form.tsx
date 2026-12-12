import type { Locale } from "@korza/i18n";
import { buyAgain } from "./buy-again";
import { BuyAgainButton } from "./buy-again-button";
import type { OrdersT } from "./orders-t";

/** "Buy again" for one past order. Only the order id is posted: the server re-reads the lines. */
export function BuyAgainForm({
  locale,
  orderId,
  orderNo,
  t,
}: {
  locale: Locale;
  orderId: string;
  orderNo: string;
  t: OrdersT;
}) {
  return (
    <form action={buyAgain}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="order" value={orderId} />
      <BuyAgainButton
        label={t("buyAgain.button")}
        pendingLabel={t("buyAgain.adding")}
        ariaLabel={t("buyAgain.label", { orderNo })}
      />
    </form>
  );
}
