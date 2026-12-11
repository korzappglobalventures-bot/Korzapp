"use client";

import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { Alert, Button, Card } from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState } from "react";
import { ActionMessage } from "../cart/action-message";
import { errorMessageKey } from "../cart/errors";
import { localePath } from "../catalog/paths";
import { payOrder } from "./pay-actions";
import type { PayState } from "./pay-types";

/**
 * The MOCK payment page (test mode only). Two buttons, one form: the pressed button's value is the
 * outcome sent to the server action. Results appear inline in a live region and stay on screen.
 */
export function PayClient({
  locale,
  orderId,
  orderNo,
  amountPaise,
}: {
  locale: Locale;
  orderId: string;
  orderNo: string;
  amountPaise: number;
}) {
  const t = useTranslations("checkout");
  const [state, formAction, pending] = useActionState<PayState, FormData>(payOrder, {
    status: "idle",
  });
  const amount = formatPaise(amountPaise, locale);

  return (
    <div className="flex flex-col gap-4">
      {/* Cannot be mistaken for a real payment: a labelled note with a dashed border, not colour alone. */}
      <div role="note" className="rounded-md border-2 border-dashed border-warning p-3">
        <p className="text-base font-bold tracking-wide">{t("pay.testBannerTitle")}</p>
        <p className="text-sm">{t("pay.testBannerHint")}</p>
      </div>

      <Card className="flex flex-col gap-1 p-4">
        <p className="text-sm text-muted-foreground">{t("pay.orderNo", { orderNo })}</p>
        <p className="text-sm text-muted-foreground">{t("pay.amountLabel")}</p>
        <p className="text-2xl font-bold tabular-nums">{amount}</p>
      </Card>

      <div aria-live="polite" className="flex flex-col gap-2">
        {pending ? <Alert variant="info">{t("pay.working")}</Alert> : null}
        {!pending && state.status === "failed" ? (
          <ActionMessage key={state.seq} variant="error">
            <p className="font-medium">{t("pay.failedHeading")}</p>
            <p>{t("pay.failedHint")}</p>
          </ActionMessage>
        ) : null}
        {!pending && state.status === "error" ? (
          <ActionMessage key={state.seq} variant="error">
            <p>{t(errorMessageKey(state.code))}</p>
          </ActionMessage>
        ) : null}
      </div>

      <form action={formAction} className="flex flex-col gap-3">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="orderId" value={orderId} />
        <Button type="submit" name="outcome" value="captured" size="lg" block loading={pending}>
          {t("pay.payButton", { amount })}
        </Button>
        <Button
          type="submit"
          name="outcome"
          value="failed"
          variant="outline"
          size="lg"
          block
          disabled={pending}
        >
          {t("pay.failButton")}
        </Button>
      </form>

      <p className="text-sm text-muted-foreground">{t("pay.holdNote")}</p>
      <Link
        href={localePath(locale, `/orders/${orderId}`)}
        className="inline-flex min-h-11 items-center self-start underline underline-offset-4"
      >
        {t("pay.viewOrder")}
      </Link>
    </div>
  );
}
