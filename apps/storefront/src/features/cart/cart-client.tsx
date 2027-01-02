"use client";

import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import {
  Alert,
  Button,
  buttonVariants,
  Card,
  Minus,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Spinner,
} from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState, useState, type FormEvent } from "react";
import { activeKey, pendingKey } from "./pending-key";
import { localePath, productPath } from "../catalog/paths";
import { shopPath } from "../shop/params";
import type { CartActionState } from "./action-types";
import { ActionMessage } from "./action-message";
import { cartAction } from "./actions";
import { CouponBox } from "./coupon-box";
import { errorMessageKey } from "./errors";
import type { CartLine, CartView } from "./types";

type T = ReturnType<typeof useTranslations<"checkout">>;
type Submit = (payload: FormData) => void;
type Mark = (e: FormEvent<HTMLFormElement>) => void;

const MAX_QTY = 20; // [TBD] mirrors the database limit; the RPC is the authority

function LineProblems({ line, locale, t }: { line: CartLine; locale: Locale; t: T }) {
  const w3 = useTranslations("wave3Storefront");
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
        if (p === "category_off") {
          return (
            <li key={p}>
              <Alert variant="error">{w3("cartWarnings.categoryOff")}</Alert>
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

/**
 * The line's photo (api.cart_line_cards). Decorative: the title next to it names the product, so the image has empty alt and the
 * link (when the product page is public) is hidden from the tab order and screen readers; the title link is the real one.
 */
function LineThumb({ line, locale }: { line: CartLine; locale: Locale }) {
  const box =
    "flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted sm:size-24";
  const img = line.card?.imageUrl ? (
    <img
      src={line.card.imageUrl}
      {...(line.card.imageSrcSet ? { srcSet: line.card.imageSrcSet, sizes: "96px" } : {})}
      alt=""
      width={96}
      height={96}
      loading="lazy"
      decoding="async"
      className="size-full object-cover"
    />
  ) : (
    <ShoppingBag aria-hidden="true" className="size-8 text-muted-foreground" />
  );
  if (line.card?.productSlug) {
    return (
      <Link
        href={productPath(locale, line.card.productSlug)}
        tabIndex={-1}
        aria-hidden="true"
        className={box}
      >
        {img}
      </Link>
    );
  }
  return (
    <div aria-hidden="true" className={box}>
      {img}
    </div>
  );
}

const stepClass =
  "inline-flex size-11 items-center justify-center rounded-full text-primary hover:bg-primary/10 aria-disabled:text-muted-foreground aria-disabled:hover:bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-disabled:pointer-events-none aria-disabled:opacity-60";

function Line({
  line,
  locale,
  pending,
  busy,
  submit,
  mark,
  t,
}: {
  line: CartLine;
  locale: Locale;
  /** Any cart action is running: controls refuse a second click (no double submit). */
  pending: boolean;
  /** THIS line's action is running: only this line shows a spinner. */
  busy: boolean;
  submit: Submit;
  mark: Mark;
  t: T;
}) {
  const canDec = line.qty > 1;
  const canInc = line.qty < MAX_QTY;
  return (
    <li className="flex gap-3 py-4">
      <LineThumb line={line} locale={locale} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium [overflow-wrap:anywhere]">
              {line.card?.productSlug ? (
                // Vertical padding on the inline link makes a 44 px target without moving the text (WCAG 2.5.8).
                <Link
                  href={productPath(locale, line.card.productSlug)}
                  className="py-3 underline-offset-4 hover:underline"
                >
                  {line.title}
                </Link>
              ) : (
                line.title
              )}
            </p>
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
            <p className="text-lg font-bold tabular-nums">
              <span className="sr-only">{t("cart.lineTotal")}: </span>
              {formatPaise(line.lineTotalPaise, locale)}
            </p>
          ) : null}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-3">
          <div
            className="flex items-center rounded-full border border-border bg-background"
            role="group"
            aria-label={t("cart.qtyLabel", { title: line.title })}
          >
            <form action={submit} onSubmit={mark}>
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
            <span className="min-w-8 text-center font-semibold tabular-nums" aria-live="polite">
              {line.qty}
            </span>
            <form action={submit} onSubmit={mark}>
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
          <form action={submit} onSubmit={mark}>
            <input type="hidden" name="intent" value="remove" />
            <input type="hidden" name="item" value={line.itemId} />
            <button
              type="submit"
              aria-label={t("cart.removeLabel", { title: line.title })}
              aria-disabled={pending || undefined}
              onClick={(e) => {
                if (pending) e.preventDefault();
              }}
              className="inline-flex min-h-11 items-center px-2 text-sm text-muted-foreground underline underline-offset-4 hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-disabled:opacity-60"
            >
              {t("cart.remove")}
            </button>
          </form>
          {/* Fixed-size slot so the row never jumps when the spinner appears. */}
          <span aria-hidden="true" className="inline-flex size-4 items-center justify-center">
            {busy ? <Spinner /> : null}
          </span>
        </div>
        <LineProblems line={line} locale={locale} t={t} />
      </div>
    </li>
  );
}

export function CartClient({ locale, cart }: { locale: Locale; cart: CartView }) {
  const t = useTranslations("checkout");
  const w3 = useTranslations("wave3Storefront");
  const [state, dispatch, pending] = useActionState<CartActionState, FormData>(cartAction, {
    status: "idle",
  });
  // One action backs every control, so `pending` is shared. Remember which control was pressed so only it shows a spinner.
  const [pressed, setPressed] = useState<string | null>(null);
  const active = activeKey(pending, pressed);
  const submit: Submit = dispatch;
  // Marked from the form's onSubmit (an urgent event): a setState made inside the action itself is part of the action's transition
  // and would only show once the action has finished, i.e. never while pending.
  const mark = (e: FormEvent<HTMLFormElement>) =>
    setPressed(pendingKey(new FormData(e.currentTarget)));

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

  const totalSoFar =
    cart.discountPaise > 0 ? cart.totalPaise - cart.deliveryFeePaise : cart.subtotalPaise;

  if (cart.lineCount === 0) {
    return (
      <div className="flex flex-col gap-4">
        {message}
        <div role="status" className="flex flex-col items-center gap-2 px-4 py-12 text-center">
          <span
            aria-hidden="true"
            className="mb-1 flex size-14 items-center justify-center rounded-full bg-secondary text-primary"
          >
            <ShoppingCart className="size-7" />
          </span>
          <p className="text-lg font-semibold">{t("cart.empty")}</p>
          <p className="max-w-prose text-muted-foreground">{t("cart.emptyHint")}</p>
          {/* Outline: the header Cart stays the one filled control on the page (as on the other empty states). */}
          <Link
            href={localePath(locale, "/")}
            className={buttonVariants({ variant: "outline", className: "mt-2" })}
          >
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
            <Card key={g.sellerId} className="rounded-2xl p-4">
              <h2 className="text-lg font-semibold [overflow-wrap:anywhere]">
                {g.sellerName && g.sellerSlug ? (
                  <Link
                    href={shopPath(locale, g.sellerSlug)}
                    className="py-2.5 underline-offset-4 hover:underline"
                  >
                    {g.sellerName}
                  </Link>
                ) : (
                  (g.sellerName ?? t("cart.shopHeading", { n: i + 1 }))
                )}
              </h2>
              {g.deliveryPaused ? (
                <Alert variant="info" className="mt-2">
                  {w3("cartWarnings.deliveryPaused", {
                    shop: g.sellerName ?? t("cart.shopHeading", { n: i + 1 }),
                  })}
                </Alert>
              ) : null}
              <ul className="divide-y divide-border">
                {g.lines.map((line) => (
                  <Line
                    key={line.itemId}
                    line={line}
                    locale={locale}
                    pending={pending}
                    busy={active === `line:${line.itemId}`}
                    submit={submit}
                    mark={mark}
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
          <form action={submit} onSubmit={mark}>
            <input type="hidden" name="intent" value="clear" />
            <Button
              type="submit"
              variant="ghost"
              loading={active === "clear"}
              disabled={pending && active !== "clear"}
              className="text-muted-foreground hover:text-destructive"
            >
              {t("cart.clear")}
            </Button>
          </form>
        </div>

        <aside aria-labelledby="summary-heading" className="h-fit lg:sticky lg:top-20">
          <Card className="flex flex-col gap-3 rounded-2xl p-4">
            <h2 id="summary-heading" className="text-lg font-semibold">
              {t("cart.summaryHeading")}
            </h2>
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt>{t("cart.subtotal")}</dt>
                <dd className="tabular-nums">{formatPaise(cart.subtotalPaise, locale)}</dd>
              </div>
              {cart.discountPaise > 0 && cart.coupon ? (
                <div className="flex justify-between gap-4 text-success">
                  <dt>{t("coupon.line", { code: cart.coupon.code })}</dt>
                  <dd className="tabular-nums">
                    {"−"}
                    {formatPaise(cart.discountPaise, locale)}
                  </dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-4">
                <dt>{t("cart.delivery")}</dt>
                <dd className="text-right text-muted-foreground">{t("cart.deliveryLater")}</dd>
              </div>
              <div className="flex justify-between gap-4 border-t border-border pt-2 text-base font-bold">
                <dt>{t("cart.total")}</dt>
                <dd className="tabular-nums">
                  {/* Items minus the server's discount; the cart has no delivery fee yet. */}
                  {formatPaise(totalSoFar, locale)}
                </dd>
              </div>
            </dl>
            {cart.discountPaise > 0 ? (
              <p className="text-sm font-medium">
                {t("coupon.youSave", { amount: formatPaise(cart.discountPaise, locale) })}
              </p>
            ) : null}
            <CouponBox locale={locale} coupon={cart.coupon} signedIn={cart.signedIn} />
            {/* From 1024 px the next step lives here; below that the bottom bar carries it (one copy per screen size). */}
            <div className="hidden flex-col gap-3 lg:flex">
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
            </div>
          </Card>
        </aside>
      </div>

      {/* Phone and tablet: the total and the next step stay in reach while the lines scroll (hidden from 1024 px, where the
          summary is a sticky sidebar). A blocked cart shows no button here; the reason is in the summary. The page reserves the
          bar's height under the footer (data-buy-bar, globals.css). */}
      <div
        data-buy-bar="lg"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <p className="flex flex-col">
            <span className="text-xs text-muted-foreground">{t("cart.total")}</span>
            <span className="text-lg font-bold tabular-nums">
              {formatPaise(totalSoFar, locale)}
            </span>
          </p>
          <div className="flex-1">
            {!cart.signedIn ? (
              <Link
                href={`${localePath(locale, "/login")}?next=${encodeURIComponent(localePath(locale, "/checkout"))}`}
                className={buttonVariants({ size: "lg", block: true })}
              >
                {t("cart.signInToCheckout")}
              </Link>
            ) : cart.ok ? (
              <Link
                href={localePath(locale, "/checkout")}
                className={buttonVariants({ size: "lg", block: true })}
              >
                {t("cart.proceed")}
              </Link>
            ) : (
              <p className="text-sm text-muted-foreground">{t("cart.blockedHint")}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
