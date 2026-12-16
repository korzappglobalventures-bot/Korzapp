"use client";

import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { Alert, Button, buttonVariants, Card, Minus, Plus } from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState } from "react";
import { localePath } from "../catalog/paths";
import type { CartActionState } from "./action-types";
import { ActionMessage } from "./action-message";
import { cartAction } from "./actions";
import { CouponBox } from "./coupon-box";
import { errorMessageKey } from "./errors";
import type { CartLine, CartView } from "./types";

type T = ReturnType<typeof useTranslations<"checkout">>;
type Submit = (payload: FormData) => void;

const MAX_QTY = 20; // [TBD] mirrors the database limit; the RPC is the authority

function LineProblems({ line, locale, t }: { line: CartLine; locale: Locale; t: T }) {
  if (line.problems.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-col gap-1.5">
      {line.problems.map((p) => {
        if (p === "price_changed") {
          return (
            <li key={p}>
              <Alert variant="info">
                {line.unitPricePaise === null
                  ? t("cart.problem.unavailable")
                  : t("cart.problem.price_changed", {
                      before: formatPaise(line.addedPricePaise, locale),
                      after: formatPaise(line.unitPricePaise, locale),
                    })}
              </Alert>
            </li>
          );
        }
        if (p === "out_of_stock") {
          return (
            <li key={p}>
              <Alert variant="error">
                {line.availableQty > 0
                  ? t("cart.problem.out_of_stock", { available: line.availableQty })
                  : t("cart.problem.out_of_stock_none")}
              </Alert>
            </li>
          );
        }
        if (p === "customisation_invalid") {
          return (
            <li key={p}>
              <Alert variant="error">{t("cart.problem.customisation_invalid")}</Alert>
            </li>
          );
        }
        if (p === "unavailable") {
          return (
            <li key={p}>
              <Alert variant="error">{t("cart.problem.unavailable")}</Alert>
            </li>
          );
        }
        return null;
      })}
    </ul>
  );
}

const stepClass =
  "inline-flex size-11 items-center justify-center rounded-md border border-border bg-background hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-disabled:pointer-events-none aria-disabled:opacity-60";

function Line({
  line,
  locale,
  pending,
  submit,
  t,
}: {
  line: CartLine;
  locale: Locale;
  pending: boolean;
  submit: Submit;
  t: T;
}) {
  const canDec = line.qty > 1;
  const canInc = line.qty < MAX_QTY;
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{line.title}</p>
          {line.customisation.length > 0 ? (
            <ul className="text-sm text-muted-foreground">
              {line.customisation.map((c) => (
                <li key={c.code}>
                  {c.label}: {c.valueLabel}
                  {c.priceDeltaPaise > 0 ? ` (+${formatPaise(c.priceDeltaPaise, locale)})` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          {line.unitPricePaise !== null ? (
            <p className="text-sm text-muted-foreground">
              {t("cart.unitPrice", { price: formatPaise(line.unitPricePaise, locale) })}
            </p>
          ) : null}
          {line.discountPaise > 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("coupon.itemOff", { amount: formatPaise(line.discountPaise, locale) })}
            </p>
          ) : null}
        </div>
        {line.lineTotalPaise !== null && !line.blocking ? (
          <p className="font-semibold tabular-nums">
            <span className="sr-only">{t("cart.lineTotal")}: </span>
            {formatPaise(line.lineTotalPaise, locale)}
          </p>
        ) : null}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-3">
        <div
          className="flex items-center gap-2"
          role="group"
          aria-label={t("cart.qtyLabel", { title: line.title })}
        >
          <form action={submit}>
            <input type="hidden" name="intent" value="set" />
            <input type="hidden" name="item" value={line.itemId} />
            <input type="hidden" name="qty" value={Math.max(1, line.qty - 1)} />
            <button
              type="submit"
              className={stepClass}
              aria-label={t("cart.decrease", { title: line.title })}
              aria-disabled={!canDec || pending || undefined}
              onClick={(e) => {
                if (!canDec || pending) e.preventDefault();
              }}
            >
              <Minus aria-hidden="true" className="size-4" />
            </button>
          </form>
          <span className="min-w-8 text-center font-medium tabular-nums" aria-live="polite">
            {line.qty}
          </span>
          <form action={submit}>
            <input type="hidden" name="intent" value="set" />
            <input type="hidden" name="item" value={line.itemId} />
            <input type="hidden" name="qty" value={Math.min(MAX_QTY, line.qty + 1)} />
            <button
              type="submit"
              className={stepClass}
              aria-label={t("cart.increase", { title: line.title })}
              aria-disabled={!canInc || pending || undefined}
              onClick={(e) => {
                if (!canInc || pending) e.preventDefault();
              }}
            >
              <Plus aria-hidden="true" className="size-4" />
            </button>
          </form>
        </div>
        <form action={submit}>
          <input type="hidden" name="intent" value="remove" />
          <input type="hidden" name="item" value={line.itemId} />
          <button
            type="submit"
            aria-label={t("cart.removeLabel", { title: line.title })}
            aria-disabled={pending || undefined}
            onClick={(e) => {
              if (pending) e.preventDefault();
            }}
            className="inline-flex min-h-11 items-center px-2 text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-disabled:opacity-60"
          >
            {t("cart.remove")}
          </button>
        </form>
      </div>
      <LineProblems line={line} locale={locale} t={t} />
    </li>
  );
}

export function CartClient({ locale, cart }: { locale: Locale; cart: CartView }) {
  const t = useTranslations("checkout");
  const [state, submit, pending] = useActionState<CartActionState, FormData>(cartAction, {
    status: "idle",
  });

  const message =
    state.status === "error" ? (
      <ActionMessage key={state.seq} variant="error">
        {t(errorMessageKey(state.code))}
      </ActionMessage>
    ) : state.status === "ok" ? (
      <ActionMessage key={state.seq} variant="success">
        {state.message === "cleared" ? t("cart.cleared") : t("cart.updated")}
      </ActionMessage>
    ) : null;

  if (cart.lineCount === 0) {
    return (
      <div className="flex flex-col gap-4">
        {message}
        <div role="status" className="flex flex-col items-center gap-2 px-4 py-12 text-center">
          <p className="text-lg font-medium">{t("cart.empty")}</p>
          <p className="max-w-prose text-muted-foreground">{t("cart.emptyHint")}</p>
          <Link href={localePath(locale, "/")} className={buttonVariants({ className: "mt-2" })}>
            {t("cart.emptyAction")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {message}
      {pending ? (
        <p className="sr-only" role="status">
          {t("cart.updating")}
        </p>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-4">
          {cart.groups.map((g, i) => (
            <Card key={g.sellerId} className="p-4">
              <h2 className="text-lg font-semibold">{t("cart.shopHeading", { n: i + 1 })}</h2>
              <ul className="divide-y divide-border">
                {g.lines.map((line) => (
                  <Line
                    key={line.itemId}
                    line={line}
                    locale={locale}
                    pending={pending}
                    submit={submit}
                    t={t}
                  />
                ))}
              </ul>
              <p className="flex justify-between border-t border-border pt-3 text-sm">
                <span>{t("cart.shopSubtotal")}</span>
                <span className="font-semibold tabular-nums">
                  {formatPaise(g.subtotalPaise, locale)}
                </span>
              </p>
            </Card>
          ))}
          <form action={submit}>
            <input type="hidden" name="intent" value="clear" />
            <Button type="submit" variant="outline" loading={pending}>
              {t("cart.clear")}
            </Button>
          </form>
        </div>

        <aside aria-labelledby="summary-heading" className="h-fit lg:sticky lg:top-4">
          <Card className="flex flex-col gap-3 p-4">
            <h2 id="summary-heading" className="text-lg font-semibold">
              {t("cart.summaryHeading")}
            </h2>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
              <dt>{t("cart.subtotal")}</dt>
              <dd className="text-right tabular-nums">{formatPaise(cart.subtotalPaise, locale)}</dd>
              {cart.discountPaise > 0 && cart.coupon ? (
                <>
                  <dt>{t("coupon.line", { code: cart.coupon.code })}</dt>
                  <dd className="text-right tabular-nums">
                    {"\u2212"}
                    {formatPaise(cart.discountPaise, locale)}
                  </dd>
                </>
              ) : null}
              <dt>{t("cart.delivery")}</dt>
              <dd className="text-right text-muted-foreground">{t("cart.deliveryLater")}</dd>
              <dt className="border-t border-border pt-2 text-base font-semibold">
                {t("cart.total")}
              </dt>
              <dd className="border-t border-border pt-2 text-right text-base font-semibold tabular-nums">
                {/* Items minus the server's discount; the cart has no delivery fee yet. */}
                {formatPaise(
                  cart.discountPaise > 0
                    ? cart.totalPaise - cart.deliveryFeePaise
                    : cart.subtotalPaise,
                  locale,
                )}
              </dd>
            </dl>
            {cart.discountPaise > 0 ? (
              <p className="text-sm font-medium">
                {t("coupon.youSave", { amount: formatPaise(cart.discountPaise, locale) })}
              </p>
            ) : null}
            <CouponBox locale={locale} coupon={cart.coupon} signedIn={cart.signedIn} />
            {!cart.signedIn ? (
              <>
                <Link
                  href={`${localePath(locale, "/login")}?next=${encodeURIComponent(localePath(locale, "/checkout"))}`}
                  className={buttonVariants({ size: "lg", block: true })}
                  aria-describedby="guest-hint"
                >
                  {t("cart.signInToCheckout")}
                </Link>
                <p id="guest-hint" className="text-sm text-muted-foreground">
                  {t("cart.signInHint")}
                </p>
              </>
            ) : cart.ok ? (
              <Link
                href={localePath(locale, "/checkout")}
                className={buttonVariants({ size: "lg", block: true })}
              >
                {t("cart.proceed")}
              </Link>
            ) : (
              <>
                <Button size="lg" block disabled aria-describedby="blocked-hint">
                  {t("cart.proceed")}
                </Button>
                <p id="blocked-hint" className="text-sm text-muted-foreground">
                  {t("cart.blockedHint")}
                </p>
              </>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
