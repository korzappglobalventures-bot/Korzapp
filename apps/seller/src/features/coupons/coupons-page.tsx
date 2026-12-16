import { formatPaise } from "@korza/shared";
import { Alert, Button, Card, EmptyState, Skeleton, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { useCoupons } from "./hooks";
import { mapCouponError } from "./model";
import { offerParts } from "./summary";
import type { Coupon } from "./schema";

const KNOWN_STATE = ["draft", "pending_approval", "active", "paused", "expired", "scheduled"];

export function StateChip({ c }: { c: Coupon }) {
  const t = useTranslations("sellerCoupons");
  const state = KNOWN_STATE.includes(c.state) ? c.state : "unknown";
  return (
    <span className="shrink-0 rounded-full border border-border bg-muted px-3 py-1 text-sm font-medium">
      {t(`state.${state}`)}
      {c.held_by_staff ? ` · ${t("state.held")}` : ""}
    </span>
  );
}

export function OfferText({ c }: { c: Coupon }) {
  const t = useTranslations("sellerCoupons");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const p = offerParts(c, locale);
  const off =
    p.off.kind === "percent"
      ? t("offer.percent", { value: p.off.value })
      : t("offer.flat", { value: p.off.value });
  return <>{p.cap ? t("offer.capped", { off, cap: p.cap }) : off}</>;
}

/** /coupons: the shop's own discount coupons. The shop pays for every rupee of them. */
export function CouponsPage() {
  const t = useTranslations("sellerCoupons");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const { agentOnly, ready } = useAgentOnly();
  const q = useCoupons(ready && !agentOnly);
  const showSkeleton = useDelayed(q.isPending);

  if (agentOnly) return <p className="text-base">{t("agentNote")}</p>;
  const items = q.data?.items ?? [];
  const rules = q.data?.rules;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("explain")}</p>
      {rules && !rules.self_serve ? (
        <p className="text-sm text-muted-foreground">{t("needsApproval")}</p>
      ) : null}
      <Link
        to="/coupons/new"
        className="inline-flex min-h-12 items-center rounded-md bg-primary px-4 text-base font-medium text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t("new")}
      </Link>
      {q.isError ? (
        <Alert variant="error">
          {t(`errors.${mapCouponError(q.error)}`)}
          <Button className="ms-3" variant="outline" onClick={() => void q.refetch()}>
            {t("retry")}
          </Button>
        </Alert>
      ) : !ready || q.isPending ? (
        showSkeleton ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <ul className="space-y-3">
          {items.map((c) => (
            <li key={c.id}>
              <Card className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <Link
                    to="/coupons/$couponId"
                    params={{ couponId: c.id }}
                    className="text-base font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {c.code}
                  </Link>
                  <StateChip c={c} />
                </div>
                <p className="text-sm">
                  <OfferText c={c} />
                  {c.title ? ` · ${c.title}` : ""}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t("budgetLine", {
                    used: formatPaise(c.used_paise, locale),
                    total: c.budget_paise === null ? "-" : formatPaise(c.budget_paise, locale),
                  })}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {q.data?.has_more ? <p className="text-sm text-muted-foreground">{t("newestOnly")}</p> : null}
    </div>
  );
}
