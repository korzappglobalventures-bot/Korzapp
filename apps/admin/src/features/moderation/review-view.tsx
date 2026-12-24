import { formatPaise } from "@korza/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Field,
  FormMessage,
  Skeleton,
  StatusChip,
  Textarea,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { env } from "../../lib/env";
import { Fact, FactCard, FactList } from "../sellers/facts";
import {
  AdminBack,
  AdminMain,
  AdminPage,
  DeskForbidden,
  DeskLoadError,
  DeskNotFound,
  isForbidden,
} from "../shell/admin-page";
import { listSearchFor } from "../shell/list-return";
import { useDecision, useModerationFlags, useReviewProduct } from "./hooks";
import { LicencesPanel } from "./licences-panel";
import { TakedownPanel } from "./takedown-panel";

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

/** A country code ("IN") in the page's words ("India"); the code itself only if the browser cannot name it. */
function countryName(code: string, locale: "en" | "hi"): string {
  try {
    return (
      new Intl.DisplayNames([locale === "hi" ? "hi-IN" : "en-IN"], { type: "region" }).of(code) ??
      code
    );
  } catch {
    return code;
  }
}

/** Moves focus to the success message when it appears: the button that was pressed is gone by then (the item left the queue state), so focus would otherwise fall to the page. */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

function BackToQueue() {
  const t = useTranslations("moderation");
  return (
    <AdminBack to="/moderation" search={listSearchFor("/moderation")}>
      {t("back")}
    </AdminBack>
  );
}

/** /moderation/$productId: the product as the shopper would see it, then approve, or reject with a reason after a red confirmation. */
export function ModerationReview({ productId }: { productId: string }) {
  const t = useTranslations("moderation");
  const tOrders = useTranslations("orders");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useReviewProduct(productId);
  const decide = useDecision(productId);
  const showSkeleton = useDelayed(q.isPending);
  const w3 = useTranslations("wave3AdminCatalog");
  const flags = useModerationFlags(q.data?.status === "in_review" ? [productId] : []);
  const [reason, setReason] = useState("");
  const [reasonMissing, setReasonMissing] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [confirmingReject, setConfirmingReject] = useState(false);
  const [done, setDone] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);

  if (q.isError) {
    const notFound = q.error.message === "not_found";
    return (
      <AdminMain narrow>
        <BackToQueue />
        {isForbidden(q.error) ? (
          <DeskForbidden headingLevel={1} />
        ) : notFound ? (
          <DeskNotFound
            headingLevel={1}
            title={t("notFound")}
            hint={t("notFoundHint")}
            backTo="/moderation"
            backSearch={listSearchFor("/moderation")}
            backLabel={t("back")}
          />
        ) : (
          <DeskLoadError
            headingLevel={1}
            title={t("errorTitle")}
            onRetry={() => void q.refetch()}
            retrying={q.isRefetching}
          />
        )}
      </AdminMain>
    );
  }
  if (q.isPending) {
    return (
      <AdminPage narrow title={t("pageTitle")} back={<BackToQueue />}>
        <div className={showSkeleton ? "space-y-3" : "invisible space-y-3"} aria-busy="true">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      </AdminPage>
    );
  }

  const p = q.data;
  const inReview = p.status === "in_review";
  const statusLabel = tOrders.has(`status.product.${p.status}` as never)
    ? tOrders(`status.product.${p.status}` as never)
    : undefined;
  const stockType = (s: string) =>
    t.has(`stockTypes.${s}` as never) ? t(`stockTypes.${s}` as never) : humaniseCode(s);

  const send = (decision: "approve" | "reject") =>
    decide
      .mutateAsync({
        productId,
        decision,
        reason: reason.trim() || null,
        expectedVersion: p.version,
        idempotencyKey: crypto.randomUUID(),
      })
      .then(
        () => {
          setDone(true);
          setReason("");
        },
        (e: unknown) => {
          setError(mapError(e));
          throw e;
        },
      );
  const approve = () => {
    setError(null);
    setDone(false);
    void send("approve").catch(() => undefined);
  };
  const askReject = () => {
    setError(null);
    setDone(false);
    if (!reason.trim()) {
      setReasonMissing(true);
      reasonRef.current?.focus();
      return;
    }
    setConfirmingReject(true);
  };

  return (
    <AdminPage
      narrow
      title={p.title}
      back={<BackToQueue />}
      description={[p.seller?.display_name, p.category.name].filter(Boolean).join(" · ")}
      meta={
        <StatusChip
          machine="product"
          status={p.status}
          label={statusLabel}
          fallbackLabel={t("statusOther")}
        />
      }
    >
      <div className="space-y-4">
        {done ? (
          <div ref={focusOnMount} tabIndex={-1} className="outline-none">
            <Alert variant="success">{t("done")}</Alert>
          </div>
        ) : null}
        {p.own_product ? <Alert variant="info">{t("own")}</Alert> : null}
        {!inReview ? <Alert variant="info">{t("notInReview")}</Alert> : null}
        {flags.data?.get(productId) ? (
          <Alert variant="info">
            {w3("flags.alert", { words: flags.data.get(productId)!.join(", ") })}
          </Alert>
        ) : null}
        <FactCard title={t("photos")}>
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
        </FactCard>
        <FactCard title={t("details")}>
          {p.description ? <p className="whitespace-pre-wrap text-sm">{p.description}</p> : null}
          <FactList>
            <Fact label={t("hsn")} value={p.hsn_code} />
            <Fact label={t("origin")} value={countryName(p.origin_country, locale)} />
            <Fact
              label={t("brand")}
              value={
                p.brand
                  ? `${p.brand.name} (${p.brand.verified ? t("brandVerified") : t("brandUnverified")})`
                  : t("brandNone")
              }
            />
            <Fact label={t("maker")} value={p.is_maker_made ? t("yes") : t("no")} />
          </FactList>
        </FactCard>
        <FactCard title={t("variantsTitle")}>
          <ul className="divide-y divide-border text-sm">
            {p.skus.map((s) => (
              <li key={s.sku_id} className="flex flex-wrap justify-between gap-3 py-2">
                <span>
                  {s.seller_sku} · {stockType(s.stock_type)}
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
        </FactCard>
        {inReview && !p.own_product ? (
          <Card className="space-y-3 p-4">
            <h2 className="text-base font-semibold">{t("decisionTitle")}</h2>
            <Field
              label={t("reason")}
              hint={t("reasonHint")}
              error={reasonMissing ? t("errors.reasonRequired") : undefined}
            >
              {(c) => (
                <Textarea
                  {...c}
                  ref={reasonRef}
                  className="min-h-24"
                  maxLength={2000}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    if (e.target.value.trim()) setReasonMissing(false);
                  }}
                />
              )}
            </Field>
            {error && !confirmingReject ? (
              <FormMessage tone="error">{t(`errors.${error}` as never)}</FormMessage>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button size="lg" loading={decide.isPending && !confirmingReject} onClick={approve}>
                {decide.isPending && !confirmingReject ? t("working") : t("approve")}
              </Button>
              <ConfirmDialog
                open={confirmingReject}
                onOpenChange={(open) => (open ? askReject() : setConfirmingReject(false))}
                trigger={
                  <Button size="lg" variant="outline" disabled={decide.isPending}>
                    {t("reject")}
                  </Button>
                }
                title={t("rejectConfirm.title")}
                description={t("rejectConfirm.body", { seller: p.seller?.display_name ?? "" })}
                confirmLabel={t("rejectConfirm.action")}
                pendingLabel={t("working")}
                cancelLabel={t("cancel")}
                tone="destructive"
                onConfirm={() => send("reject")}
                error={error ? t(`errors.${error}` as never) : null}
              >
                <figure className="space-y-1 rounded-md bg-muted p-3 text-sm">
                  <figcaption className="font-medium text-muted-foreground">
                    {t("rejectConfirm.reasonLabel")}
                  </figcaption>
                  <blockquote className="whitespace-pre-wrap">{reason.trim()}</blockquote>
                </figure>
              </ConfirmDialog>
            </div>
          </Card>
        ) : null}
        {p.seller?.id && !p.own_product ? <LicencesPanel sellerId={p.seller.id} /> : null}
        <TakedownPanel
          productId={productId}
          status={p.status}
          version={p.version}
          own={p.own_product}
        />
      </div>
    </AdminPage>
  );
}
