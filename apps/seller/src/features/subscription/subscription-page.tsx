import { Alert, Button, Card, Select, Skeleton } from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { useLocale, useTranslations } from "use-intl";
import { useState } from "react";
import { useSellerProducts } from "../products/hooks";
import {
  useMySubscription,
  usePlans,
  useRequestSubscription,
  useSetSponsoredProduct,
} from "./hooks";
import { mapSubscriptionError } from "./model";
import type { Plan } from "./schema";

function ErrorLine({ error }: { error: unknown }) {
  const t = useTranslations("sellerSubscription");
  if (!error) return null;
  return <Alert variant="error">{t(`errors.${mapSubscriptionError(error)}`)}</Alert>;
}

function PlanRow({ plan, onPick, pending }: { plan: Plan; onPick: () => void; pending: boolean }) {
  const t = useTranslations("sellerSubscription");
  const locale = useLocale() as "en" | "hi";
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div>
        <p className="font-medium">{plan.name}</p>
        <p className="text-sm text-muted-foreground">
          {formatPaise(plan.price_paise, locale)} / {t(`periods.${plan.billing_period}`)}
        </p>
      </div>
      <Button onClick={onPick} disabled={pending}>
        {t("subscribe")}
      </Button>
    </Card>
  );
}

function SponsoredProductPicker({ subscriptionId }: { subscriptionId: string }) {
  const t = useTranslations("sellerSubscription");
  const products = useSellerProducts("published", undefined);
  const setProduct = useSetSponsoredProduct();
  const items = products.data?.pages.flatMap((p) => p.items) ?? [];
  const [productId, setProductId] = useState("");

  if (products.isLoading) return <Skeleton className="h-10 w-full" />;
  if (items.length === 0)
    return <p className="text-sm text-muted-foreground">{t("noPublished")}</p>;

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t("pickProduct")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={productId}
          onChange={(e) => setProductId(e.target.value)}
          aria-label={t("pickProduct")}
        >
          <option value="">{t("choose")}</option>
          {items.map((p) => (
            <option key={p.product_id} value={p.product_id}>
              {p.title}
            </option>
          ))}
        </Select>
        <Button
          variant="outline"
          disabled={!productId || setProduct.isPending}
          onClick={() => (productId ? setProduct.mutate({ subscriptionId, productId }) : undefined)}
        >
          {t("saveProduct")}
        </Button>
      </div>
      <ErrorLine error={setProduct.error} />
    </div>
  );
}

/** /settings/subscription: a paid, Sponsored product slot (1 per page). Payment is recorded by Korza staff, by hand. */
export function SubscriptionPage() {
  const t = useTranslations("sellerSubscription");
  const locale = useLocale() as "en" | "hi";
  const plans = usePlans();
  const current = useMySubscription();
  const request = useRequestSubscription();

  if (plans.isLoading || current.isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  if (plans.isError || current.isError) {
    return (
      <Card className="space-y-3 p-4" role="alert">
        <p>{t("loadError")}</p>
        <Button
          variant="outline"
          onClick={() => {
            void plans.refetch();
            void current.refetch();
          }}
        >
          {t("retry")}
        </Button>
      </Card>
    );
  }

  const sub = current.data;
  const open = sub && ["pending_payment", "awaiting_approval", "active"].includes(sub.status);

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      {sub ? (
        <Card className="space-y-2 p-4">
          <p className="font-medium">{t(`status.${sub.status}`)}</p>
          <p className="text-sm text-muted-foreground">
            {sub.plan_name} · {formatPaise(sub.amount_paise, locale)} /{" "}
            {t(`periods.${sub.billing_period}`)}
          </p>
          {sub.status === "pending_payment" ? (
            <p className="text-sm text-muted-foreground">{t("waitingPayment")}</p>
          ) : null}
          {sub.status === "awaiting_approval" ? (
            <p className="text-sm text-muted-foreground">{t("waitingApproval")}</p>
          ) : null}
          {sub.status === "rejected" && sub.decision_reason ? (
            <Alert variant="error">{sub.decision_reason}</Alert>
          ) : null}
          {sub.status === "active" && sub.period_end ? (
            <p className="text-sm text-muted-foreground">
              {t("activeUntil", { when: new Date(sub.period_end).toLocaleDateString(locale) })}
            </p>
          ) : null}
        </Card>
      ) : null}
      {open ? <SponsoredProductPicker subscriptionId={sub!.id} /> : null}
      {!open ? (
        <div className="space-y-3">
          <p className="text-sm font-medium">{t("choosePlan")}</p>
          <ErrorLine error={request.error} />
          {(plans.data ?? []).map((p) => (
            <PlanRow
              key={p.id}
              plan={p}
              pending={request.isPending}
              onPick={() => request.mutate({ planId: p.id, idempotencyKey: crypto.randomUUID() })}
            />
          ))}
          {(plans.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noPlans")}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
