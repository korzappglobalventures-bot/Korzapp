import { GST_STATES } from "@korza/shared";
import { Alert, Button, Card, EmptyState, Skeleton, buttonVariants, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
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

function Details({ review }: { review: Review }) {
  const t = useTranslations("onboarding");
  const none = t("review.notAdded");
  const state =
    GST_STATES.find((s) => s.code === review.home_state_code)?.name ?? review.home_state_code;
  const masked = (last4: string | null | undefined) => (last4 ? t("kyc.masked", { last4 }) : none);
  return (
    <Card className="p-4">
      <h2 className="mb-1 text-base font-semibold">{t("review.detailsTitle")}</h2>
      <dl className="divide-y divide-border">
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
        <Row label={t("review.bank")} value={masked(review.bank?.account_last4)} />
      </dl>
    </Card>
  );
}

function Documents({ review, reviewable }: { review: Review; reviewable: boolean }) {
  const t = useTranslations("onboarding");
  const act = useReviewDocument(review.seller_id);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<ErrorKey | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const view = async (id: string) => {
    setError(null);
    setOpening(id);
    try {
      window.open(await fetchDocumentUrl(id), "_blank", "noopener,noreferrer");
    } catch (e) {
      setError(mapError(e));
    } finally {
      setOpening(null);
    }
  };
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
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={opening === d.id}
                    aria-label={`${t("review.view")} ${typeLabel(d.doc_type)}`}
                    onClick={() => void view(d.id)}
                  >
                    {opening === d.id ? t("review.viewing") : t("review.view")}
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
              {rejecting === d.id ? (
                <div className="space-y-2">
                  <label className="block text-sm font-medium" htmlFor={`reason-${d.id}`}>
                    {t("review.docReason")}
                  </label>
                  <textarea
                    id={`reason-${d.id}`}
                    className="min-h-20 w-full rounded-md border border-border bg-background p-2 text-sm"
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

function Decision({ review }: { review: Review }) {
  const t = useTranslations("onboarding");
  const act = useReviewSeller(review.seller_id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<ErrorKey | null>(null);
  const [done, setDone] = useState(false);

  const decide = async (decision: "approve" | "reject" | "request_info") => {
    setError(null);
    setDone(false);
    if (decision !== "approve" && !reason.trim()) {
      setError("reasonRequired");
      return;
    }
    try {
      await act.mutateAsync({
        sellerId: review.seller_id,
        decision,
        reason: reason.trim() || null,
        expectedVersion: review.version,
        idempotencyKey: crypto.randomUUID(),
      });
      setDone(true);
      setReason("");
    } catch (e) {
      setError(mapError(e));
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("review.decisionTitle")}</h2>
      {error ? <Alert variant="error">{t(`review.errors.${error}` as never)}</Alert> : null}
      {done ? <Alert variant="success">{t("review.done")}</Alert> : null}
      <div>
        <label className="block text-sm font-medium" htmlFor="decision-reason">
          {t("review.reason")}
        </label>
        <textarea
          id="decision-reason"
          className="mt-1 min-h-24 w-full rounded-md border border-border bg-background p-2 text-sm"
          maxLength={2000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <p className="text-sm text-muted-foreground">{t("review.reasonHint")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="lg" disabled={act.isPending} onClick={() => void decide("approve")}>
          {act.isPending ? t("review.working") : t("review.approve")}
        </Button>
        <Button
          size="lg"
          variant="outline"
          disabled={act.isPending}
          onClick={() => void decide("request_info")}
        >
          {t("review.askInfo")}
        </Button>
        <Button
          size="lg"
          variant="outline"
          disabled={act.isPending}
          onClick={() => void decide("reject")}
        >
          {t("review.rejectApplication")}
        </Button>
      </div>
    </Card>
  );
}

/** /kyc/$sellerId: one application for the reviewer. Documents are opened through the signed-URL function; decisions need a reason where the database says so. */
export function ReviewView({ sellerId }: { sellerId: string }) {
  const t = useTranslations("onboarding");
  const q = useReview(sellerId);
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
      <Details review={review} />
      <Documents review={review} reviewable={reviewable} />
      {reviewable ? <Decision review={review} /> : null}
    </div>
  );
}
