import { GST_STATES } from "@korza/shared";
import {
  Alert,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  EmptyState,
  Skeleton,
  buttonVariants,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { SellerRemoval } from "../sellers/seller-removal";
import { fetchDocumentUrl } from "./api";
import { useReview, useReviewDocument, useReviewSeller } from "./hooks";
import type { Review } from "./review-schema";

type ErrorKey =
  | "network"
  | "forbidden"
  | "stale"
  | "notReviewable"
  | "makerChecker"
  | "documentsPending"
  | "reasonRequired"
  | "viewFailed"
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
    case "documents_pending":
      return "documentsPending";
    case "reason_required":
      return "reasonRequired";
    case "view_failed":
      return "viewFailed";
  }
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}

function SubmittedAt({ review }: { review: Review }) {
  const t = useTranslations("onboarding");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const events = review.timeline.filter((e) => e.kind === "submitted" || e.kind === "resubmitted");
  const last = events[events.length - 1];
  return (
    <Row
      label={t("review.submittedAt")}
      value={last ? formatDateTime(last.at, locale) : t("review.notAdded")}
    />
  );
}

function Details({ review }: { review: Review }) {
  const t = useTranslations("onboarding");
  const none = t("review.notAdded");
  const state =
    GST_STATES.find((s) => s.code === review.home_state_code)?.name ?? review.home_state_code;
  const masked = (last4: string | null | undefined) => (last4 ? t("kyc.masked", { last4 }) : none);
  const status = t.has(`status.badge.${review.status}` as never)
    ? t(`status.badge.${review.status}` as never)
    : review.status;
  return (
    <Card className="p-4">
      <h2 className="mb-1 text-base font-semibold">{t("review.detailsTitle")}</h2>
      <dl className="divide-y divide-border">
        <Row label={t("review.sellerId")} value={review.seller_id} />
        <Row label={t("review.status")} value={status} />
        <SubmittedAt review={review} />
        <Row label={t("review.legalName")} value={review.legal_name ?? none} />
        <Row
          label={t("review.segment")}
          value={
            t.has(`kyc.segment.${review.tax_segment}` as never)
              ? t(`kyc.segment.${review.tax_segment}` as never)
              : review.tax_segment
          }
        />
        <Row label={t("review.state")} value={state} />
        {review.tax_segment === "A" ? (
          <Row label={t("review.gstin")} value={review.gstin ?? none} />
        ) : null}
        {review.tax_segment === "C" ? (
          <Row label={t("review.enrolment")} value={review.enrolment_number ?? none} />
        ) : null}
        <Row label={t("review.udyam")} value={review.udyam_number ?? none} />
        <Row label={t("review.pan")} value={masked(review.pan_last4)} />
      </dl>
    </Card>
  );
}

function BankAndPickup({ review }: { review: Review }) {
  const t = useTranslations("onboarding");
  const none = t("review.notAdded");
  const bank = review.bank;
  const address = (review.warehouse?.address ?? {}) as Record<string, unknown>;
  const text = (k: string) => (typeof address[k] === "string" ? (address[k] as string) : "");
  const stateName =
    text("state") || GST_STATES.find((s) => s.code === text("state_code"))?.name || "";
  return (
    <>
      <Card className="p-4">
        <h2 className="mb-1 text-base font-semibold">{t("review.bankTitle")}</h2>
        <dl className="divide-y divide-border">
          <Row label={t("review.bankHolder")} value={bank?.holder ?? none} />
          <Row
            label={t("review.bankAccount")}
            value={bank ? t("kyc.masked", { last4: bank.account_last4 }) : none}
          />
          <Row label={t("review.bankIfsc")} value={bank?.ifsc ?? none} />
          <Row
            label={t("review.bankStatus")}
            value={
              bank
                ? t.has(`review.bankStatuses.${bank.status}` as never)
                  ? t(`review.bankStatuses.${bank.status}` as never)
                  : bank.status
                : none
            }
          />
        </dl>
      </Card>
      <Card className="p-4">
        <h2 className="mb-1 text-base font-semibold">{t("review.pickupTitle")}</h2>
        {review.warehouse ? (
          <dl className="divide-y divide-border">
            <Row label={t("review.pickupLabel")} value={review.warehouse.label} />
            <Row
              label={t("review.pickupAddress")}
              value={[text("line1"), text("line2")].filter(Boolean).join(", ") || none}
            />
            <Row label={t("review.pickupCity")} value={text("city") || none} />
            <Row label={t("review.pickupState")} value={stateName || none} />
            <Row label={t("review.pickupPincode")} value={review.warehouse.pincode} />
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">{t("review.pickupNone")}</p>
        )}
      </Card>
    </>
  );
}

function MissingInfo({ review }: { review: Review }) {
  const t = useTranslations("onboarding");
  if (review.missing.length === 0) return null;
  const label = (key: string) => {
    if (key.startsWith("document:")) {
      const type = key.slice("document:".length);
      return t("actions.missing.document", {
        type: t.has(`status.documents.types.${type}` as never)
          ? t(`status.documents.types.${type}` as never)
          : type,
      });
    }
    return t.has(`actions.missing.${key}` as never) ? t(`actions.missing.${key}` as never) : key;
  };
  return (
    <Alert variant="error">
      <p className="font-medium">{t("review.missingTitle")}</p>
      <ul className="list-disc pl-5 text-sm">
        {review.missing.map((m) => (
          <li key={m}>{label(m)}</li>
        ))}
      </ul>
    </Alert>
  );
}

/** Fetches one short-lived signed URL and shows the file. Remounted (key) to get a fresh link, so no state is reset inside the effect. */
function PreviewFrame({ documentId, label }: { documentId: string; label: string }) {
  const t = useTranslations("onboarding");
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetchDocumentUrl(documentId)
      .then((u) => live && setUrl(u))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [documentId]);

  if (failed) return <Alert variant="error">{t("review.errors.viewFailed")}</Alert>;
  if (!url) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {t("review.previewLoading")}
      </p>
    );
  }
  return (
    <>
      <iframe
        title={t("review.previewOf", { name: label })}
        src={url}
        className="h-[70vh] w-full rounded-md border border-border bg-muted"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{t("review.previewHint")}</p>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({ size: "sm", variant: "outline" })}
        >
          {t("review.previewNewTab")}
        </a>
      </div>
    </>
  );
}

/**
 * The uploaded file, shown inside the application through a short-lived signed URL (the kyc-document-url function; the bucket stays private and
 * no permanent address is ever shown). The URL lives about a minute, so a blank frame is fixed with Reload preview, which asks for a new one.
 */
function DocumentPreview({
  documentId,
  label,
  onClose,
}: {
  documentId: string;
  label: string;
  onClose: () => void;
}) {
  const t = useTranslations("onboarding");
  const [nonce, setNonce] = useState(0);
  return (
    <div
      className="space-y-2 rounded-md border border-border p-3"
      role="region"
      aria-label={t("review.previewOf", { name: label })}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{t("review.previewOf", { name: label })}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setNonce((n) => n + 1)}>
            {t("review.previewReload")}
          </Button>
          <Button size="sm" variant="outline" onClick={onClose}>
            {t("review.previewClose")}
          </Button>
        </div>
      </div>
      <PreviewFrame key={nonce} documentId={documentId} label={label} />
    </div>
  );
}

function Documents({ review, reviewable }: { review: Review; reviewable: boolean }) {
  const t = useTranslations("onboarding");
  const act = useReviewDocument(review.seller_id);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<ErrorKey | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const locale = useLocale() === "hi" ? "hi" : "en";
  const decide = async (documentId: string, decision: "verified" | "rejected") => {
    setError(null);
    if (decision === "rejected" && !reason.trim()) {
      setError("reasonRequired");
      return;
    }
    try {
      await act.mutateAsync({
        documentId,
        decision,
        reason: decision === "rejected" ? reason.trim() : null,
        idempotencyKey: crypto.randomUUID(),
      });
      setRejecting(null);
      setReason("");
    } catch (e) {
      setError(mapError(e));
    }
  };
  const typeLabel = (type: string) =>
    t.has(`status.documents.types.${type}` as never)
      ? t(`status.documents.types.${type}` as never)
      : type;

  return (
    <Card className="p-4">
      <h2 className="mb-2 text-base font-semibold">{t("review.documentsTitle")}</h2>
      {error ? (
        <Alert variant="error" className="mb-2">
          {t(`review.errors.${error}` as never)}
        </Alert>
      ) : null}
      {review.documents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("review.noDocuments")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {review.documents.map((d) => (
            <li key={d.id} className="space-y-2 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{typeLabel(d.doc_type)}</p>
                  <p className="text-sm text-muted-foreground">
                    {t.has(`review.docStatus.${d.status}` as never)
                      ? t(`review.docStatus.${d.status}` as never)
                      : d.status}
                    {d.status === "rejected" && d.reason ? ` · ${d.reason}` : ""}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t("review.uploadedOn", { date: formatDateTime(d.created_at, locale) })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    aria-label={`${t("review.view")} ${typeLabel(d.doc_type)}`}
                    aria-expanded={previewing === d.id}
                    onClick={() => setPreviewing(previewing === d.id ? null : d.id)}
                  >
                    {t("review.view")}
                  </Button>
                  {reviewable ? (
                    <>
                      <Button
                        variant="outline"
                        disabled={act.isPending || d.status === "verified"}
                        aria-label={`${t("review.verify")} ${typeLabel(d.doc_type)}`}
                        onClick={() => void decide(d.id, "verified")}
                      >
                        {t("review.verify")}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={act.isPending}
                        aria-label={`${t("review.reject")} ${typeLabel(d.doc_type)}`}
                        onClick={() => {
                          setRejecting(rejecting === d.id ? null : d.id);
                          setReason("");
                          setError(null);
                        }}
                      >
                        {t("review.reject")}
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
              {previewing === d.id ? (
                <DocumentPreview
                  documentId={d.id}
                  label={typeLabel(d.doc_type)}
                  onClose={() => setPreviewing(null)}
                />
              ) : null}
              {rejecting === d.id ? (
                <div className="space-y-2">
                  <label className="block text-sm font-medium" htmlFor={`reason-${d.id}`}>
                    {t("review.docReason")}
                  </label>
                  <textarea
                    id={`reason-${d.id}`}
                    className="min-h-20 w-full rounded-md border border-border bg-background p-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    maxLength={2000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <Button disabled={act.isPending} onClick={() => void decide(d.id, "rejected")}>
                    {act.isPending ? t("review.working") : t("review.confirmReject")}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Moves focus to the success message when it appears: the Decision card is gone by then (the application left kyc_pending), so focus would otherwise fall to the page. */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

type FinalDecision = "approve" | "reject" | "request_info";

function Decision({ review, onDone }: { review: Review; onDone: () => void }) {
  const t = useTranslations("onboarding");
  const act = useReviewSeller(review.seller_id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<ErrorKey | null>(null);
  const [confirming, setConfirming] = useState<FinalDecision | null>(null);
  // The element that opened the confirmation dialog: focus goes back to it when the dialog closes (the dialog has no trigger element).
  const opener = useRef<HTMLElement | null>(null);
  const unverified = review.documents.filter((d) => d.status !== "verified").length;

  // Asking is cheap; deciding is not: a reason is checked first, then the reviewer confirms in a dialog.
  const ask = (decision: FinalDecision) => {
    setError(null);
    if (decision !== "approve" && !reason.trim()) {
      setError("reasonRequired");
      return;
    }
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirming(decision);
  };

  const decide = async (decision: FinalDecision) => {
    if (act.isPending) return; // one request at a time: a second click cannot send a second decision
    try {
      await act.mutateAsync({
        sellerId: review.seller_id,
        decision,
        reason: reason.trim() || null,
        expectedVersion: review.version,
        idempotencyKey: crypto.randomUUID(),
      });
      onDone();
      setReason("");
    } catch (e) {
      setError(mapError(e));
    } finally {
      setConfirming(null);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("review.decisionTitle")}</h2>
      {error ? <Alert variant="error">{t(`review.errors.${error}` as never)}</Alert> : null}
      <div>
        <label className="block text-sm font-medium" htmlFor="decision-reason">
          {t("review.reason")}
        </label>
        <textarea
          id="decision-reason"
          className="mt-1 min-h-24 w-full rounded-md border border-border bg-background p-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          maxLength={2000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <p className="text-sm text-muted-foreground">{t("review.reasonHint")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="lg" disabled={act.isPending} onClick={() => ask("approve")}>
          {t("review.approve")}
        </Button>
        <Button
          size="lg"
          variant="outline"
          disabled={act.isPending}
          onClick={() => ask("request_info")}
        >
          {t("review.askInfo")}
        </Button>
        <Button size="lg" variant="outline" disabled={act.isPending} onClick={() => ask("reject")}>
          {t("review.rejectApplication")}
        </Button>
      </div>
      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => (open || act.isPending ? undefined : setConfirming(null))}
      >
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming ? t(`review.confirm.${confirming}.title` as never) : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming
                ? (t as unknown as (k: string, v: Record<string, string>) => string)(
                    `review.confirm.${confirming}.body`,
                    { name: review.display_name },
                  )
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirming === "approve" && unverified > 0 ? (
            <Alert variant="error">{t("review.confirm.unverified", { count: unverified })}</Alert>
          ) : null}
          {confirming && confirming !== "approve" ? (
            <p className="rounded-md border border-border p-2 text-sm">{reason.trim()}</p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={act.isPending}>{t("review.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={act.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (confirming) void decide(confirming);
              }}
            >
              {act.isPending ? t("review.working") : t("review.confirm.action")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** /kyc/$sellerId: one application for the reviewer. Documents are opened through the signed-URL function; decisions need a reason where the database says so. */
export function ReviewView({ sellerId }: { sellerId: string }) {
  const t = useTranslations("onboarding");
  const q = useReview(sellerId);
  const navigate = useNavigate();
  const [done, setDone] = useState(false);
  const showSkeleton = useDelayed(q.isPending);
  const back = (
    <Link to="/kyc" className={buttonVariants({ variant: "outline" })}>
      {t("review.back")}
    </Link>
  );

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    const notFound = q.error.message === "not_found";
    return (
      <EmptyState
        role="alert"
        title={notFound ? t("review.notFound") : t("review.loadError")}
        {...(forbidden ? { hint: t("review.forbidden") } : {})}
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
        <Skeleton className="h-40 w-full" />
      </div>
    ) : null;
  }

  const review = q.data;
  const pending = review.status === "kyc_pending";
  const reviewable = pending && !review.own_application;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{review.display_name}</h2>
          {review.created_by_is_agent ? (
            <p className="text-sm text-muted-foreground">{t("review.agent")}</p>
          ) : null}
        </div>
        {back}
      </div>
      {review.own_application ? <Alert variant="info">{t("review.own")}</Alert> : null}
      {!pending ? (
        <Alert variant="info">{t("review.notPending", { status: review.status })}</Alert>
      ) : null}
      {pending ? <MissingInfo review={review} /> : null}
      <Details review={review} />
      <BankAndPickup review={review} />
      <Documents review={review} reviewable={reviewable} />
      {done ? (
        <div ref={focusOnMount} tabIndex={-1} className="outline-none">
          <Alert variant="success">{t("review.done")}</Alert>
        </div>
      ) : null}
      {reviewable ? <Decision review={review} onDone={() => setDone(true)} /> : null}
      {!review.own_application ? (
        <SellerRemoval
          sellerId={review.seller_id}
          name={review.display_name}
          status={review.status}
          onDone={(kind) => void (kind === "delete" ? navigate({ to: "/kyc" }) : q.refetch())}
        />
      ) : null}
    </div>
  );
}
