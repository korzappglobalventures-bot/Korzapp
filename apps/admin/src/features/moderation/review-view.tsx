import { formatPaise } from "@korza/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogTitle,
  Field,
  FormMessage,
  Skeleton,
  StatusChip,
  Textarea,
  ZoomIn,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { useRef, useState, type ReactNode } from "react";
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
import type { ReviewProduct } from "./schema";
import { TakedownPanel } from "./takedown-panel";

type ModerationImage = ReviewProduct["images"][number];

function imageUrl(path: string): string {
  return `${env.supabaseUrl}/storage/v1/object/public/${path}`;
}

/** A pill in the same neutral style the licences checklist uses for a status that is not success/failure. */
function Pill({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground">
      {children}
    </span>
  );
}

/**
 * The photos card: a single photo shown large, or a gallery grid for several. Either way, clicking a photo opens
 * it full size in a dialog (products-15 CRITICAL: exactly one <img> per item on first render, never a hero copy
 * plus a thumbnail copy of the same item, so a one-photo listing still has exactly one <img> on the page).
 */
function PhotoShowcase({ images, title }: { images: ModerationImage[]; title: string }) {
  const t = useTranslations("moderation");
  const [zoom, setZoom] = useState<ModerationImage | null>(null);
  if (images.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("noPhotos")}</p>;
  }
  const frameClass =
    images.length === 1
      ? "aspect-auto max-h-80 w-full rounded-lg border border-border bg-muted/30 object-contain"
      : "aspect-square w-full rounded-md border border-border object-cover";
  return (
    <>
      <ul className={images.length === 1 ? "" : "grid grid-cols-2 gap-3 sm:grid-cols-3"}>
        {images.map((m) => (
          <li key={m.id} className="relative">
            <button
              type="button"
              className="group block w-full rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              aria-label={t("photoZoom.open")}
              onClick={() => setZoom(m)}
            >
              <img src={imageUrl(m.path)} alt={m.alt ?? title} className={frameClass} />
              <span className="pointer-events-none absolute right-2 top-2 flex size-8 items-center justify-center rounded-full border border-border bg-background/90 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                <ZoomIn aria-hidden="true" className="size-4" />
              </span>
            </button>
          </li>
        ))}
      </ul>
      <Dialog open={zoom !== null} onOpenChange={(open) => !open && setZoom(null)}>
        <DialogContent className="max-w-3xl p-2 sm:p-4">
          <DialogTitle className="sr-only">{t("photoZoom.title")}</DialogTitle>
          {zoom ? (
            <img
              src={imageUrl(zoom.path)}
              alt={zoom.alt ?? title}
              className="max-h-[80vh] w-full rounded-md object-contain"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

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
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="space-y-4 lg:col-span-7">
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
            <PhotoShowcase images={p.images} title={p.title} />
          </FactCard>
          <FactCard title={t("details")}>
            {p.description ? (
              <p className="whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-sm">
                {p.description}
              </p>
            ) : null}
            <FactList>
              <Fact
                label={t("hsn")}
                value={<span className="font-mono tabular-nums">{p.hsn_code}</span>}
              />
              <Fact label={t("origin")} value={countryName(p.origin_country, locale)} />
              <Fact
                label={t("brand")}
                value={
                  p.brand ? (
                    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      {p.brand.name}
                      <span
                        className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
                          p.brand.verified
                            ? "border-success text-success"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {p.brand.verified ? t("brandVerified") : t("brandUnverified")}
                      </span>
                    </span>
                  ) : (
                    t("brandNone")
                  )
                }
              />
              <Fact label={t("maker")} value={p.is_maker_made ? t("yes") : t("no")} />
            </FactList>
          </FactCard>
          <FactCard title={t("variantsTitle")}>
            <ul className="divide-y divide-border text-sm">
              {p.skus.map((s) => (
                <li
                  key={s.sku_id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono">{s.seller_sku}</span>
                    <Pill>
                      {stockType(s.stock_type)}
                      {s.lead_time_days ? ` · ${t("leadDays", { days: s.lead_time_days })}` : ""}
                    </Pill>
                    {!s.active ? <Pill>{t("hidden")}</Pill> : null}
                  </span>
                  <span className="text-right tabular-nums">
                    <span className="font-semibold">
                      {s.selling_paise ? formatPaise(s.selling_paise, locale) : t("noPrice")}
                    </span>
                    <span className="text-muted-foreground">
                      {" "}
                      / {t("mrp")} {formatPaise(s.mrp_paise, locale)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </FactCard>
        </div>
        <div className="space-y-4 lg:sticky lg:top-6 lg:col-span-5">
          {inReview && !p.own_product ? (
            <Card className="space-y-3 border-t-4 border-t-primary p-4">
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
      </div>
    </AdminPage>
  );
}
