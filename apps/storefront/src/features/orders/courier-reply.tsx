"use client";

import { Button } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { ActionMessage } from "../cart/action-message";
import type { CourierReplyState } from "./action-types";
import { replyCourierQuestion } from "./courier-actions";

/** Two buttons: try delivering again, or send the parcel back to the shop (the order is then refunded by the usual return rules). */
export function CourierReply({
  locale,
  orderId,
  shipmentId,
}: {
  locale: string;
  orderId: string;
  shipmentId: string;
}) {
  const t = useTranslations("orders");
  const [state, submit, pending] = useActionState<CourierReplyState, FormData>(
    replyCourierQuestion,
    { status: "idle" },
  );
  return (
    <form action={submit} className="flex flex-col gap-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="order" value={orderId} />
      <input type="hidden" name="shipment" value={shipmentId} />
      {state.status === "error" ? (
        <ActionMessage variant="error">{t("courierTracking.replyError")}</ActionMessage>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="answer" value="reattempt" disabled={pending}>
          {t("courierTracking.tryAgain")}
        </Button>
        <Button type="submit" name="answer" value="return" variant="outline" disabled={pending}>
          {t("courierTracking.sendBack")}
        </Button>
      </div>
    </form>
  );
}
