"use client";

import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { Button, Field, Input, StockBadge, type StockTone } from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState, useId, useRef, useState } from "react";
import { localePath } from "../catalog/paths";
import type { AddToCartState } from "./action-types";
import { ActionMessage } from "./action-message";
import { addToCart } from "./actions";
import { checkCustomisation, type CustomisationField } from "./customisation";
import { errorMessageKey } from "./errors";

export type PanelSku = {
  skuId: string;
  label: string;
  /** Base selling price; customisation extras are added to it on screen (the database prices the order). */
  pricePaise: number;
  priceLabel: string;
  mrpLabel: string | null;
  stockLabel: string;
  tone: StockTone;
  inStock: boolean;
  maxQty: number;
};

/**
 * Option picker + add-to-cart for the product page. One <form> (hidden inputs) is submitted by
 * the desktop button and the mobile sticky-bar buttons through the `form` attribute, so there is a
 * single pending state and a single result message. Adding never moves focus. The phone bar also
 * has "Buy now" (DESIGN 2.1): the same form with `intent=buy`, which adds and goes on to checkout.
 */
export function AddToCartPanel({
  locale,
  slug,
  skus,
  fields = [],
  showOptions,
  optionsHeading,
  mrpPrefix,
}: {
  locale: Locale;
  slug: string;
  skus: PanelSku[];
  /** Personalisation inputs of the product (0083); none for most products. */
  fields?: CustomisationField[];
  showOptions: boolean;
  optionsHeading: string;
  /** The word before the struck price in the phone bar ("MRP"), as in the price block. */
  mrpPrefix?: string;
}) {
  const t = useTranslations("checkout");
  const formId = useId();
  const [state, formAction, pending] = useActionState<AddToCartState, FormData>(addToCart, {
    status: "idle",
  });
  const firstInStock = skus.find((s) => s.inStock) ?? skus[0]!;
  const [selectedId, setSelectedId] = useState(firstInStock.skuId);
  const [qty, setQty] = useState(1);
  // Which bar button was pressed, so only that one shows the busy label.
  const [intent, setIntent] = useState<"add" | "buy">("add");
  const selected = skus.find((s) => s.skuId === selectedId) ?? firstInStock;
  const maxQty = Math.max(1, Math.min(20, selected.maxQty));
  const effectiveQty = Math.min(qty, maxQty);
  const canAdd = selected.inStock;

  // Customisation (0083): the same rules as the database, checked before the form is sent.
  const [values, setValues] = useState<Record<string, string>>({});
  const [showErrors, setShowErrors] = useState(false);
  const fieldRefs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({});
  const check = checkCustomisation(fields, values);
  const hasFields = fields.length > 0;
  const unitPaise = selected.pricePaise + check.deltaPaise;
  const guardedAction = (fd: FormData) => {
    const first = fields.find((f) => check.problems[f.code]);
    if (first) {
      setShowErrors(true);
      fieldRefs.current[first.code]?.focus();
      return;
    }
    formAction(fd);
  };

  const message =
    state.status === "ok" ? (
      <ActionMessage key={state.seq} variant="success">
        <span>{t("add.added", { qty: state.qty })}</span>{" "}
        <Link
          href={localePath(locale, "/cart")}
          className="font-medium underline underline-offset-4"
        >
          {t("add.viewCart")}
        </Link>
      </ActionMessage>
    ) : state.status === "error" ? (
      <ActionMessage key={state.seq} variant="error">
        {t(errorMessageKey(state.code))}
      </ActionMessage>
    ) : null;

  const button = (extra?: string, variant: "default" | "outline" = "default") => {
    const busy = pending && intent === "add";
    return (
      <Button
        type="submit"
        form={formId}
        name="intent"
        value="add"
        block
        size="lg"
        variant={variant}
        loading={busy}
        disabled={(!canAdd && !pending) || (pending && intent !== "add")}
        aria-describedby={!canAdd ? `${formId}-unavailable` : undefined}
        onClick={() => setIntent("add")}
        className={extra}
      >
        {/* A sold-out option says so on the button itself, not only as a faded "Add to cart". */}
        {busy ? t("add.adding") : canAdd ? t("add.button") : t("add.soldOut")}
      </Button>
    );
  };
  const buyNow = () => {
    const busy = pending && intent === "buy";
    return (
      <Button
        type="submit"
        form={formId}
        name="intent"
        value="buy"
        block
        size="lg"
        loading={busy}
        disabled={pending && intent !== "buy"}
        onClick={() => setIntent("buy")}
        className="px-2 whitespace-normal leading-tight"
      >
        {busy ? t("add.buying") : t("add.buyNow")}
      </Button>
    );
  };
  // The reason a sold-out option cannot be added: shown once, on every width (the phone bar's button points at it too).
  const unavailableNote = !canAdd ? (
    <p id={`${formId}-unavailable`} className="text-sm text-muted-foreground">
      {t("add.unavailable")}
    </p>
  ) : null;

  return (
    <>
      <form id={formId} action={guardedAction} className="contents">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="sku" value={selected.skuId} />
        <input type="hidden" name="qty" value={effectiveQty} />
        {hasFields ? (
          <input type="hidden" name="customisation" value={JSON.stringify(check.values)} />
        ) : null}
      </form>

      {showOptions ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-lg font-semibold">{optionsHeading}</legend>
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {skus.map((sku) => (
              <li key={sku.skuId}>
                <label
                  className={`flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2 ${sku.inStock ? "" : "cursor-not-allowed opacity-70"}`}
                >
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="sku-choice"
                      value={sku.skuId}
                      checked={sku.skuId === selected.skuId}
                      disabled={!sku.inStock}
                      onChange={() => setSelectedId(sku.skuId)}
                      className="size-5 accent-primary"
                    />
                    <span className="font-medium">{sku.label}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    <StockBadge label={sku.stockLabel} tone={sku.tone} />
                    <span className="font-semibold tabular-nums">{sku.priceLabel}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}

      {hasFields ? (
        <fieldset className="flex flex-col gap-3 rounded-md border border-border p-3">
          <legend className="px-1 text-lg font-semibold">{t("customise.heading")}</legend>
          {fields.map((f) => {
            const problem = showErrors ? check.problems[f.code] : undefined;
            const error = problem
              ? t(`customise.error.${problem}`, { max: f.maxLen ?? 0 })
              : undefined;
            const labelText =
              f.type === "text" && f.priceDeltaPaise > 0
                ? `${f.label} (+${formatPaise(f.priceDeltaPaise, locale)})`
                : f.label;
            return (
              <Field
                key={f.code}
                label={f.required ? labelText : `${labelText} — ${t("customise.optional")}`}
                required={f.required}
                error={error}
                hint={
                  f.type === "text"
                    ? t("customise.counter", {
                        used: [...(values[f.code] ?? "")].length,
                        max: f.maxLen ?? 0,
                      })
                    : undefined
                }
              >
                {(control) =>
                  f.type === "text" ? (
                    <Input
                      {...control}
                      ref={(el: HTMLInputElement | null) => {
                        fieldRefs.current[f.code] = el;
                      }}
                      value={values[f.code] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [f.code]: e.target.value }))}
                    />
                  ) : (
                    <select
                      {...control}
                      ref={(el) => {
                        fieldRefs.current[f.code] = el;
                      }}
                      value={values[f.code] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [f.code]: e.target.value }))}
                      className="h-12 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <option value="">{t("customise.choose")}</option>
                      {f.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.priceDeltaPaise > 0
                            ? `${o.label} (+${formatPaise(o.priceDeltaPaise, locale)})`
                            : o.label}
                        </option>
                      ))}
                    </select>
                  )
                }
              </Field>
            );
          })}
          <p className="text-sm font-medium tabular-nums" aria-live="polite">
            {t("customise.yourPrice", { price: formatPaise(unitPaise, locale) })}
          </p>
          <p className="text-sm text-muted-foreground">{t("customise.terms")}</p>
        </fieldset>
      ) : null}

      {/* No quantity to choose for an option that cannot be added. */}
      <div className={canAdd ? "flex items-center gap-3" : "hidden"}>
        <label htmlFor={`${formId}-qty`} className="text-sm font-medium">
          {t("add.quantity")}
        </label>
        <select
          id={`${formId}-qty`}
          value={effectiveQty}
          onChange={(e) => setQty(Number(e.target.value))}
          disabled={!canAdd}
          className="h-11 rounded-md border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {Array.from({ length: maxQty }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>

      <div className="hidden flex-col gap-2 md:flex">{button()}</div>
      {unavailableNote}
      <div className="hidden md:block">{message}</div>
      <p className="text-sm text-muted-foreground">{t("add.paymentNote")}</p>

      {/* Mobile sticky bar: same form, same state. The message above the button is hidden at md+
          (display:none is not announced), so exactly one copy is read out per viewport. */}
      <div
        data-buy-bar="md"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden"
      >
        <div className="mx-auto flex max-w-6xl flex-col gap-2">
          {message}
          <div className="flex items-center gap-3">
            <div className="flex flex-col">
              {selected.mrpLabel ? (
                <span className="text-xs text-muted-foreground">
                  {mrpPrefix ? `${mrpPrefix} ` : null}
                  <s>{selected.mrpLabel}</s>
                </span>
              ) : null}
              <span className="text-lg font-bold tabular-nums">
                {hasFields ? formatPaise(unitPaise, locale) : selected.priceLabel}
              </span>
            </div>
            {canAdd ? (
              <div className="grid flex-1 grid-cols-2 gap-2">
                {button("px-2 whitespace-normal leading-tight", "outline")}
                {buyNow()}
              </div>
            ) : (
              <div className="flex-1">{button()}</div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
