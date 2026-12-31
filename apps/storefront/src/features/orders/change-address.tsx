"use client";

import { Button, Card } from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState } from "react";
import { ActionMessage } from "../cart/action-message";
import type { ChangeAddressState } from "./action-types";
import { changeOrderAddress } from "./actions";

export type AddressChoice = { addressId: string; label: string; detail: string };

const KNOWN = [
  "not_authenticated",
  "invalid_input",
  "not_found",
  "invalid_state",
  "refund_in_progress",
  "already_changed",
  "same_address",
  "state_change_not_allowed",
  "address_too_far",
  "address_pin_needed",
  "address_not_served",
  "address_extra_prepaid",
  "extra_charge_not_accepted",
];

/**
 * "Change delivery address" with an inline form (one change, before dispatch). Rendered only when the
 * server says `can_change_address`. Only same-state saved addresses are offered; the server repeats
 * every check. Opening moves focus to the heading; "Keep current address" returns it to the opener.
 */
export function ChangeAddress({
  locale,
  orderId,
  choices,
}: {
  locale: string;
  orderId: string;
  choices: AddressChoice[];
}) {
  const t = useTranslations("orders");
  const [open, setOpen] = useState(false);
  const [state, submit, pending] = useActionState<ChangeAddressState, FormData>(
    changeOrderAddress,
    { status: "idle" },
  );
  const openerRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) headingRef.current?.focus();
    else if (wasOpen.current) openerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!open) {
    return (
      <div>
        <Button ref={openerRef} variant="outline" onClick={() => setOpen(true)}>
          {t("address.button")}
        </Button>
      </div>
    );
  }

  return (
    <Card className="p-4">
      <form action={submit} className="flex flex-col gap-4" aria-labelledby="address-heading">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="order" value={orderId} />
        <div className="flex flex-col gap-1">
          <h2
            id="address-heading"
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-semibold outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            {t("address.formHeading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("address.formBody")}</p>
          <p className="text-sm text-muted-foreground">{t("address.stateHint")}</p>
        </div>

        {choices.length === 0 ? (
          <p>{t("address.noOther")}</p>
        ) : (
          <fieldset className="flex flex-col gap-2" disabled={state.status === "confirm"}>
            <legend className="mb-1 font-medium">{t("address.legend")}</legend>
            {choices.map((c, n) => (
              <div
                key={c.addressId}
                className="flex min-h-11 items-start gap-3 rounded-md border border-border p-3"
              >
                <input
                  id={`addr-${c.addressId}`}
                  type="radio"
                  name="address"
                  value={c.addressId}
                  defaultChecked={
                    state.status === "confirm" ? c.addressId === state.addressId : n === 0
                  }
                  className="mt-1 size-5 shrink-0 accent-primary"
                />
                <label htmlFor={`addr-${c.addressId}`} className="flex flex-col gap-0.5">
                  <span className="font-medium">{c.label}</span>
                  <span className="text-sm text-muted-foreground">{c.detail}</span>
                </label>
              </div>
            ))}
          </fieldset>
        )}

        {state.status === "confirm" ? (
          <>
            <input type="hidden" name="accept" value={state.extraPaise} />
            <input type="hidden" name="address" value={state.addressId} />
            <ActionMessage key={state.seq} variant="info">
              {t("address.extraCharge", {
                amount: formatPaise(state.extraPaise, locale === "hi" ? "hi" : "en"),
              })}
            </ActionMessage>
          </>
        ) : null}
        {state.status === "error" ? (
          <ActionMessage key={state.seq} variant="error">
            {t(`address.errors.${KNOWN.includes(state.code) ? state.code : "generic"}`)}
          </ActionMessage>
        ) : null}
        <p className="sr-only" role="status">
          {pending ? t("address.saving") : ""}
        </p>

        <div className="flex flex-wrap gap-3">
          {choices.length > 0 ? (
            <Button type="submit" loading={pending}>
              {state.status === "confirm" ? t("address.confirmExtra") : t("address.submit")}
            </Button>
          ) : null}
          <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>
            {t("address.keep")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
