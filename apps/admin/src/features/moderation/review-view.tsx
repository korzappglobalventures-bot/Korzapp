import { formatPaise } from "@korza/shared";
import { Alert, Button, Card, EmptyState, Skeleton, buttonVariants, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { env } from "../../lib/env";
import { useDecision, useReviewProduct } from "./hooks";

type ErrorKey =
  | "network"
  | "forbidden"
  | "stale"
  | "notReviewable"
  | "makerChecker"
  | "incomplete"
  | "reasonRequired"
  | "unknown";

function mapError(error: unknown): ErrorKey {
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "stale_version":
      return "stale";
    case "not_reviewable":
      return "notReviewable";
    case "maker_checker":
      return "makerChecker";
    case "incomplete":
      return "incomplete";
    case "reason_required":
      return "reasonRequired";
  }
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}

/** Moves focus to the success message when it appears: the button that was pressed is gone by then (the item left the queue state), so focus would otherwise fall to the page. */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

/** /moderation/$productId: the product as the shopper would see it, then approve or reject with a reason. */
export function ModerationReview({ productId }: { productId: string }) {
  const t = useTranslations("moderation");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useReviewProduct(productId);
  const decide = useDecision(productId);
  const showSkeleton = useDelayed(q.isPending);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<ErrorKey | null>(null);
  const [done, setDone] = useState(false);
  const back = (
    <Link to="/moderation" className={buttonVariants({ variant: "outline" })}>
      {t("back")}
    </Link>
  );

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    const notFound = q.error.message === "not_found";
    return (
      <EmptyState
        role="alert"
        title={notFound ? t("notFound") : t("errorTitle")}
        {...(forbidden ? { hint: t("errorForbidden") } : {})}
        action={
          forbidden || notFound ? (
            back
          ) : (
            <Button onClick={() => void q.refetch()}>{t("retry")}</Button>
          )
        }
      />
    );
  }
  if (q.isPending) {
    return showSkeleton ? (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    ) : null;
  }

  const p = q.data;
  const inReview = p.status === "in_review";
  const act = async (decision: "approve" | "reject") => {
    setError(null);
    setDone(false);
    if (decision === "reject" && !reason.trim()) {
      setError("reasonRequired");
      return;
    }
    try {
      await decide.mutateAsync({
        productId,
        decision,
        reason: reason.trim() || null,
        expectedVersion: p.version,
        idempotencyKey: crypto.randomUUID(),
      });
      setDone(true);
      setReason("");
    } catch (e) {
      setError(mapError(e));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{p.title}</h2>
          <p className="text-sm text-muted-foreground">
            {p.seller?.display_name} · {p.category.name}
          </p>
        </div>
        {back}
      </div>
      {done ? (
        <div ref={focusOnMount} tabIndex={-1} className="outline-none">
          <Alert variant="success">{t("done")}</Alert>
        </div>
      ) : null}
      {p.own_product ? <Alert variant="info">{t("own")}</Alert> : null}
      {!inReview ? <Alert variant="info">{t("notInReview", { status: p.status })}</Alert> : null}
      <Card className="space-y-2 p-4">
        <h3 className="text-base font-semibold">{t("photos")}</h3>
        {p.images.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noPhotos")}</p>
        ) : (
          <ul className="grid grid-cols-3 gap-2">
            {p.images.map((m) => (
              <li key={m.id}>
                <img
                  src={`${env.supabaseUrl}/storage/v1/object/public/${m.path}`}
                  alt={m.alt ?? p.title}
                  className="aspect-square w-full rounded-md object-cover"
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="p-4">
        <h3 className="mb-1 text-base font-semibold">{t("details")}</h3>
        {p.description ? <p className="mb-2 whitespace-pre-wrap text-sm">{p.description}</p> : null}
        <dl className="divide-y divide-border text-sm">
          <div className="flex justify-between py-1.5">
            <dt className="text-muted-foreground">{t("hsn")}</dt>
            <dd className="font-medium">{p.hsn_code}</dd>
          </div>
          <div className="flex justify-between py-1.5">
            <dt className="text-muted-foreground">{t("origin")}</dt>
            <dd className="font-medium">{p.origin_country}</dd>
          </div>
          <div className="flex justify-between py-1.5">
            <dt className="text-muted-foreground">{t("brand")}</dt>
            <dd className="font-medium">
              {p.brand
                ? `${p.brand.name} (${p.brand.verified ? t("brandVerified") : t("brandUnverified")})`
                : t("brandNone")}
            </dd>
          </div>
          <div className="flex justify-between py-1.5">
            <dt className="text-muted-foreground">{t("maker")}</dt>
            <dd className="font-medium">{p.is_maker_made ? t("yes") : t("no")}</dd>
          </div>
        </dl>
      </Card>
      <Card className="p-4">
        <h3 className="mb-1 text-base font-semibold">{t("variantsTitle")}</h3>
        <ul className="divide-y divide-border text-sm">
          {p.skus.map((s) => (
            <li key={s.sku_id} className="flex justify-between gap-3 py-2">
              <span>
                {s.seller_sku} · {t(`stockTypes.${s.stock_type}` as never)}
                {s.lead_time_days ? ` · ${t("leadDays", { days: s.lead_time_days })}` : ""}
                {!s.active ? ` · ${t("hidden")}` : ""}
              </span>
              <span className="tabular-nums">
                {s.selling_paise ? formatPaise(s.selling_paise, locale) : t("noPrice")}
                <span className="text-muted-foreground">
                  {" "}
                  / {t("mrp")} {formatPaise(s.mrp_paise, locale)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {inReview && !p.own_product ? (
        <Card className="space-y-3 p-4">
          <h3 className="text-base font-semibold">{t("decisionTitle")}</h3>
          {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
          <div>
            <label className="block text-sm font-medium" htmlFor="mod-reason">
              {t("reason")}
            </label>
            <textarea
              id="mod-reason"
              className="mt-1 min-h-24 w-full rounded-md border border-border bg-background p-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <p className="text-sm text-muted-foreground">{t("reasonHint")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" disabled={decide.isPending} onClick={() => void act("approve")}>
              {decide.isPending ? t("working") : t("approve")}
            </Button>
            <Button
              size="lg"
              variant="outline"
              disabled={decide.isPending}
              onClick={() => void act("reject")}
            >
              {t("reject")}
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
