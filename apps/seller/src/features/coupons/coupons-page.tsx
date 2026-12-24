import { formatPaise } from "@korza/shared";
import {
  Alert,
  Button,
  buttonVariants,
  Card,
  ChevronRight,
  cn,
  EmptyState,
  Skeleton,
  TicketPercent,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { useCoupons } from "./hooks";
import { mapCouponError } from "./model";
import { offerParts } from "./summary";
import type { Coupon } from "./schema";

const KNOWN_STATE = ["draft", "pending_approval", "active", "paused", "expired", "scheduled"];
const STATE_TONE: Record<string, string> = {
  active: "bg-success/10 text-success",
  pending_approval: "bg-info/10 text-info",
  paused: "bg-warning/10 text-warning",
  draft: "bg-warning/10 text-warning",
  scheduled: "bg-info/10 text-info",
  expired: "bg-muted text-muted-foreground",
  unknown: "bg-muted text-muted-foreground",
};

export function StateChip({ c }: { c: Coupon }) {
  const t = useTranslations("sellerCoupons");
  const state = KNOWN_STATE.includes(c.state) ? c.state : "unknown";
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-3 py-1 text-sm font-medium",
        STATE_TONE[state] ?? STATE_TONE.unknown,
      )}
    >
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
    <div className="space-y-5">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground">{t("explain")}</p>
        {rules && !rules.self_serve ? (
          <p className="text-sm text-muted-foreground">{t("needsApproval")}</p>
        ) : null}
      </div>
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
        <Card className="rounded-2xl border-dashed p-8">
          <EmptyState icon={<TicketPercent aria-hidden="true" />} title={t("empty")} />
        </Card>
      ) : (
        <>
          <Card className="hidden overflow-hidden rounded-2xl md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th scope="col" className="px-4 py-3 font-medium">
                    {t("columns.code")}
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    {t("columns.offer")}
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    {t("columns.budget")}
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    {t("columns.status")}
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    {t("columns.action")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr
                    key={c.id}
                    className="border-b border-border transition-colors last:border-0 hover:bg-secondary/30"
                  >
                    <th scope="row" className="px-4 py-3 text-left font-medium">
                      <Link
                        to="/coupons/$couponId"
                        params={{ couponId: c.id }}
                        className="font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline"
                      >
                        {c.code}
                      </Link>
                    </th>
                    <td className="px-4 py-3">
                      <p>
                        <OfferText c={c} />
                      </p>
                      {c.title ? <p className="text-xs text-muted-foreground">{c.title}</p> : null}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {c.budget_paise === null
                        ? t("budgetLineNoLimit", { used: formatPaise(c.used_paise, locale) })
                        : t("budgetLine", {
                            used: formatPaise(c.used_paise, locale),
                            total: formatPaise(c.budget_paise, locale),
                          })}
                    </td>
                    <td className="px-4 py-3">
                      <StateChip c={c} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        to="/coupons/$couponId"
                        params={{ couponId: c.id }}
                        className={cn(
                          buttonVariants({ variant: "outline", size: "sm" }),
                          "min-h-9",
                        )}
                      >
                        {t("openAction")}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <ul className="space-y-3 md:hidden">
            {items.map((c) => (
              <li key={c.id}>
                <Link
                  to="/coupons/$couponId"
                  params={{ couponId: c.id }}
                  className="block rounded-2xl outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Card className="space-y-2 rounded-2xl p-4">
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-base font-semibold">{c.code}</span>
                      <div className="flex items-center gap-2">
                        <StateChip c={c} />
                        <ChevronRight
                          aria-hidden="true"
                          className="size-5 shrink-0 text-muted-foreground"
                        />
                      </div>
                    </div>
                    <p className="text-sm">
                      <OfferText c={c} />
                      {c.title ? ` · ${c.title}` : ""}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {c.budget_paise === null
                        ? t("budgetLineNoLimit", { used: formatPaise(c.used_paise, locale) })
                        : t("budgetLine", {
                            used: formatPaise(c.used_paise, locale),
                            total: formatPaise(c.budget_paise, locale),
                          })}
                    </p>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {q.data?.has_more ? <p className="text-sm text-muted-foreground">{t("newestOnly")}</p> : null}
    </div>
  );
}
