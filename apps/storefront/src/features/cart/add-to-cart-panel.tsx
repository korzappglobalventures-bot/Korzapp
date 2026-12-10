"use client";

import type { Locale } from "@korza/i18n";
import { Button, StockBadge, type StockTone } from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { localePath } from "../catalog/paths";
import type { AddToCartState } from "./action-types";
import { ActionMessage } from "./action-message";
import { addToCart } from "./actions";
import { errorMessageKey } from "./errors";

export type PanelSku = {
  skuId: string;
  label: string;
  priceLabel: string;
  mrpLabel: string | null;
  stockLabel: string;
  tone: StockTone;
  inStock: boolean;
  maxQty: number;
};

/**
 * Option picker + add-to-cart for the product page. One <form> (hidden inputs) is submitted by
 * the desktop button and the mobile sticky-bar button through the `form` attribute, so there is a
 * single pending state and a single result message. Adding never moves focus.
 */
export function AddToCartPanel({
  locale,
  slug,
  skus,
  showOptions,
  optionsHeading,
}: {
  locale: Locale;
  slug: string;
  skus: PanelSku[];
  showOptions: boolean;
  optionsHeading: string;
}) {
  const t = useTranslations("checkout");
  const formId = useId();
  const [state, formAction, pending] = useActionState<AddToCartState, FormData>(addToCart, {
    status: "idle",
  });
  const firstInStock = skus.find((s) => s.inStock) ?? skus[0]!;
  const [selectedId, setSelectedId] = useState(firstInStock.skuId);
  const [qty, setQty] = useState(1);
  const selected = skus.find((s) => s.skuId === selectedId) ?? firstInStock;
  const maxQty = Math.max(1, Math.min(20, selected.maxQty));
  const effectiveQty = Math.min(qty, maxQty);
  const canAdd = selected.inStock;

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

  const button = (extra?: string) => (
    <Button
      type="submit"
      form={formId}
      block
      size="lg"
      loading={pending}
      disabled={!canAdd && !pending}
      aria-describedby={!canAdd ? `${formId}-unavailable` : undefined}
      className={extra}
    >
      {pending ? t("add.adding") : t("add.button")}
    </Button>
  );

  return (
    <>
      <form id={formId} action={formAction} className="contents">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="sku" value={selected.skuId} />
        <input type="hidden" name="qty" value={effectiveQty} />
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

      <div className="flex items-center gap-3">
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

      <div className="hidden flex-col gap-2 md:flex">
        {button()}
        {!canAdd ? (
          <p id={`${formId}-unavailable`} className="text-sm text-muted-foreground">
            {t("add.unavailable")}
          </p>
        ) : null}
        <div className="hidden md:block">{message}</div>
        <p className="text-sm text-muted-foreground">{t("add.paymentNote")}</p>
      </div>

      {/* Mobile sticky bar: same form, same state. The message above the button is hidden at md+
          (display:none is not announced), so exactly one copy is read out per viewport. */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background p-3 md:hidden">
        <div className="mx-auto flex max-w-6xl flex-col gap-2">
          {message}
          <div className="flex items-center gap-3">
            <div className="flex flex-col">
              {selected.mrpLabel ? (
                <span className="text-xs text-muted-foreground line-through">
                  {selected.mrpLabel}
                </span>
              ) : null}
              <span className="text-lg font-bold tabular-nums">{selected.priceLabel}</span>
            </div>
            <div className="flex-1">{button()}</div>
          </div>
        </div>
      </div>
    </>
  );
}
