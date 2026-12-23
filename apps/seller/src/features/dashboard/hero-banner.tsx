import { formatPaise, maskIndianMobile } from "@korza/shared";
import { Skeleton, buttonVariants, cn } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { useEarnings } from "../earnings/hooks";
import { useSellerOrders } from "../orders/hooks";

/**
 * The seller home screen's hero: who is signed in, a welcome line, the two things most sellers come
 * here to do (review orders, manage products), and the running "owed to you" balance overlapping its
 * bottom edge. A plain styled div, not a `Card`: the white balance box sits inside it and the design
 * system refuses a card nested in a card.
 */
export function HeroBanner({ phone }: { phone: string }) {
  const t = useTranslations("dashboard");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const orders = useSellerOrders("confirmed", 1);
  const earnings = useEarnings();
  const pending = orders.isPending || orders.isError ? 0 : orders.data.total;
  const payable = earnings.data?.pages[0]?.balances.seller_payable;
  // The Earnings card below already explains an error in full; this box only ever shows a number, never repeats that text.
  const showEarningsBox = !earnings.isError;

  return (
    <div className="relative overflow-hidden rounded-[20px] bg-[linear-gradient(135deg,var(--primary-hover),var(--primary))] p-6 text-primary-foreground sm:p-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,transparent_42%,rgba(255,255,255,0.12)_52%,transparent_62%)]"
      />
      <div className="relative space-y-4 pb-14 sm:max-w-md sm:pb-6">
        <p className="text-sm text-primary-foreground/80">
          {t("greeting", { phone: maskIndianMobile(phone) })}
        </p>
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold sm:text-3xl">{t("hero.welcome")}</h2>
          <p className="text-sm text-primary-foreground/80">{t("hero.subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link
            to="/orders"
            search={{ status: "confirmed" }}
            className={buttonVariants({ variant: "secondary" })}
          >
            {t("hero.reviewOrders", { count: pending })}
          </Link>
          <Link
            to="/products"
            className="inline-flex min-h-12 items-center rounded-md border border-primary-foreground/50 px-5 text-base font-medium text-primary-foreground hover:bg-primary-foreground/10"
          >
            {t("catalog.cta")}
          </Link>
        </div>
      </div>
      {/* Overlaps the banner's bottom-right edge on wide screens; stacks below it on narrow ones. Hidden, not errored, when earnings fail to load: the Earnings card below already explains why. */}
      {showEarningsBox ? (
        <div
          className={cn(
            "relative w-full max-w-[220px] rounded-xl border border-border bg-background p-4 text-foreground shadow-sm",
            "sm:absolute sm:right-6 sm:bottom-0 sm:translate-y-1/2",
          )}
        >
          {earnings.isPending ? (
            <Skeleton className="h-14 w-24" />
          ) : (
            <>
              <p className="text-xs text-muted-foreground">{t("earnings.owedToYou")}</p>
              <p className="text-xl font-semibold tabular-nums">
                {formatPaise(payable?.posted_paise ?? 0, locale)}
              </p>
              {payable && payable.pending_paise > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t("earnings.pending", { amount: formatPaise(payable.pending_paise, locale) })}
                </p>
              ) : null}
            </>
          )}
          {!orders.isPending && !orders.isError && pending > 0 ? (
            <span className="mt-2 inline-block rounded-full bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
              {t("hero.ordersPending", { count: pending })}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
