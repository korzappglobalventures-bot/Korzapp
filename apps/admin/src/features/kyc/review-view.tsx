import { GST_STATES } from "@korza/shared";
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
  buttonVariants,
  formatDateTime,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState, useEffect } from "react";
import { useLocale, useTranslations } from "use-intl";
import { Fact, FactCard, FactList } from "../sellers/facts";
import { SellerRemoval } from "../sellers/seller-removal";
import { useSellerStatusLabel } from "../sellers/sellers-view";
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
import { fetchDocumentUrl } from "./api";
import { useReview, useReviewDocument, useReviewSeller } from "./hooks";
import { useSegmentLabel } from "./kyc-view";
import { PrecheckPanel } from "./precheck";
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

function usePageLocale(): "en" | "hi" {
  return useLocale() === "hi" ? "hi" : "en";
}

/** Document type words; an unknown type reads "Other document", never the code (backlog people-catalog-3). */
function useDocTypeLabel() {
  const t = useTranslations("onboarding");
  return (type: string) =>
    t.has(`status.documents.types.${type}` as never)
      ? t(`status.documents.types.${type}` as never)
      : t("status.documents.types.other");
}

/** The seller id, shortened, with a copy button for the full value (backlog people-catalog-24). */
function SellerIdValue({ id }: { id: string }) {
  const t = useTranslations("onboarding");
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      <span className="font-mono tabular-nums" title={id}>
        {id.length > 12 ? `${id.slice(0, 8)}…` : id}
      </span>
      <Button
        size="sm"
        variant="outline"
        aria-label={t("review.copyIdLabel")}
        onClick={() => {
          void navigator.clipboard?.writeText(id).then(() => setCopied(true));
        }}
      >
        {copied ? t("review.copied") : t("review.copyId")}
      </Button>
    </span>
  );
}

function Details({ review }: { review: Review }) {
  const t = useTranslations("onboarding");
  const locale = usePageLocale();
  const segment = useSegmentLabel();
  const none = t("review.notAdded");
  const state = GST_STATES.find((s) => s.code === review.home_state_code)?.name ?? none;
  const masked = (last4: string | null | undefined) => (last4 ? t("kyc.masked", { last4 }) : none);
  const events = review.timeline.filter((e) => e.kind === "submitted" || e.kind === "resubmitted");
  const submitted = events[events.length - 1];
  return (
    <FactCard title={t("review.detailsTitle")}>
      <FactList>
        <Fact
          label={t("review.submittedAt")}
          value={submitted ? formatDateTime(submitted.at, locale) : none}
        />
        <Fact label={t("review.legalName")} value={review.legal_name ?? none} />
        <Fact label={t("review.segment")} value={segment(review.tax_segment)} />
        <Fact label={t("review.state")} value={state} />
        {review.tax_segment === "A" ? (
          <Fact label={t("review.gstin")} value={review.gstin ?? none} />
        ) : null}
        {review.tax_segment === "C" ? (
          <Fact label={t("review.enrolment")} value={review.enrolment_number ?? none} />
        ) : null}
        <Fact label={t("review.udyam")} value={review.udyam_number ?? none} />
        <Fact label={t("review.pan")} value={masked(review.pan_last4)} />
        <Fact label={t("review.sellerId")} value={<SellerIdValue id={review.seller_id} />} />
      </FactList>
    </FactCard>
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
  const bankStatus = (s: string) =>
    t.has(`review.bankStatuses.${s}` as never)
      ? t(`review.bankStatuses.${s}` as never)
      : humaniseCode(s);
  return (
    <>
      <FactCard title={t("review.bankTitle")}>
        <FactList>
          <Fact label={t("review.bankHolder")} value={bank?.holder ?? none} />
          <Fact
            label={t("review.bankAccount")}
            value={bank ? t("kyc.masked", { last4: bank.account_last4 }) : none}
          />
          <Fact label={t("review.bankIfsc")} value={bank?.ifsc ?? none} />
          <Fact label={t("review.bankStatus")} value={bank ? bankStatus(bank.status) : none} />
        </FactList>
      </FactCard>
      <FactCard title={t("review.pickupTitle")}>
        {review.warehouse ? (
          <FactList>
            <Fact label={t("review.pickupLabel")} value={review.warehouse.label} />
            <Fact
              label={t("review.pickupAddress")}
              value={[text("line1"), text("line2")].filter(Boolean).join(", ") || none}
            />
            <Fact label={t("review.pickupCity")} value={text("city") || none} />
            <Fact label={t("review.pickupState")} value={stateName || none} />
            <Fact label={t("review.pickupPincode")} value={review.warehouse.pincode} />
          </FactList>
        ) : (
          <p className="text-sm text-muted-foreground">{t("review.pickupNone")}</p>
        )}
      </FactCard>
    </>
  );
}

function MissingInfo({ review }: { review: Review }) {
  const t = useTranslations("onboarding");
  const docType = useDocTypeLabel();
  if (review.missing.length === 0) return null;
  const label = (key: string) => {
    if (key.startsWith("document:")) {
      return t("actions.missing.document", { type: docType(key.slice("document:".length)) });
    }
    return t.has(`actions.missing.${key}` as never)
      ? t(`actions.missing.${key}` as never)
      : humaniseCode(key);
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
      // The frame's own height is kept while the link loads, so the page below does not jump (layout shift).
      <div className="flex h-[70vh] w-full items-center justify-center rounded-md border border-border bg-muted">
        <p className="text-sm text-muted-foreground" role="status">
          {t("review.previewLoading")}
        </p>
      </div>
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
  const docType = useDocTypeLabel();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonMissing, setReasonMissing] = useState(false);
  // A failed write is shown on the row it belongs to, not at the top of the card.
  const [error, setError] = useState<{ doc: string; key: ErrorKey } | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const locale = usePageLocale();

  const closeReject = () => {
    setRejecting(null);
    setReason("");
    setReasonMissing(false);
  };
  const decide = async (documentId: string, decision: "verified" | "rejected") => {
    setError(null);
    if (decision === "rejected" && !reason.trim()) {
      setReasonMissing(true);
      reasonRef.current?.focus();
      return;
    }
    try {
      await act.mutateAsync({
        documentId,
        decision,
        reason: decision === "rejected" ? reason.trim() : null,
        idempotencyKey: crypto.randomUUID(),
      });
      closeReject();
    } catch (e) {
      setError({ doc: documentId, key: mapError(e) });
    }
  };
  const docStatus = (s: string) =>
    t.has(`review.docStatus.${s}` as never) ? t(`review.docStatus.${s}` as never) : undefined;

  return (
    <FactCard title={t("review.documentsTitle")}>
      {review.documents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("review.noDocuments")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {review.documents.map((d) => (
            <li key={d.id} className="space-y-2 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-1">
                  <p className="font-medium">{docType(d.doc_type)}</p>
                  <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <StatusChip
                      machine="kyc_document"
                      status={d.status}
                      label={docStatus(d.status)}
                      fallbackLabel={t("review.docStatusOther")}
                    />
                    {d.status === "rejected" && d.reason ? <span>{d.reason}</span> : null}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t("review.uploadedOn", { date: formatDateTime(d.created_at, locale) })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    aria-label={`${t("review.view")} ${docType(d.doc_type)}`}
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
                        aria-label={`${t("review.verify")} ${docType(d.doc_type)}`}
                        onClick={() => void decide(d.id, "verified")}
                      >
                        {t("review.verify")}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={act.isPending}
                        aria-label={`${t("review.reject")} ${docType(d.doc_type)}`}
                        aria-expanded={rejecting === d.id}
                        onClick={() => {
                          if (rejecting === d.id) {
                            closeReject();
                          } else {
                            closeReject();
                            setRejecting(d.id);
                            requestAnimationFrame(() => reasonRef.current?.focus());
                          }
                          setError(null);
                        }}
                      >
                        {t("review.reject")}
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
              {error?.doc === d.id ? (
                <Alert variant="error">{t(`review.errors.${error.key}` as never)}</Alert>
              ) : null}
              {previewing === d.id ? (
                <DocumentPreview
                  documentId={d.id}
                  label={docType(d.doc_type)}
                  onClose={() => setPreviewing(null)}
                />
              ) : null}
              {rejecting === d.id ? (
                <div className="space-y-3 rounded-md border border-border p-3">
                  <Field
                    label={t("review.docReason")}
                    hint={t("review.docReasonHint")}
                    required
                    error={reasonMissing ? t("review.errors.reasonRequired") : undefined}
                  >
                    {(c) => (
                      <Textarea
                        {...c}
                        ref={reasonRef}
                        maxLength={2000}
                        value={reason}
                        onChange={(e) => {
                          setReason(e.target.value);
                          if (e.target.value.trim()) setReasonMissing(false);
                        }}
                      />
                    )}
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="destructive"
                      loading={act.isPending}
                      onClick={() => void decide(d.id, "rejected")}
                    >
                      {t("review.confirmReject")}
                    </Button>
                    <Button variant="outline" disabled={act.isPending} onClick={closeReject}>
                      {t("review.cancel")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </FactCard>
  );
}

/** Moves focus to the success message when it appears: the Decision card is gone by then (the application left kyc_pending), so focus would otherwise fall to the page. */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

type FinalDecision = "approve" | "reject" | "request_info";
const DECISIONS: FinalDecision[] = ["approve", "request_info", "reject"];

function Decision({ review, onDone }: { review: Review; onDone: () => void }) {
  const t = useTranslations("onboarding");
  const act = useReviewSeller(review.seller_id);
  const [reason, setReason] = useState("");
  const [reasonMissing, setReasonMissing] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [confirming, setConfirming] = useState<FinalDecision | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const unverified = review.documents.filter((d) => d.status !== "verified").length;

  // Asking is cheap; deciding is not: a reason is checked first, then the reviewer confirms in a dialog. The dialog's
  // trigger is the button itself, so focus returns to it when the dialog closes.
  const ask = (decision: FinalDecision) => {
    setError(null);
    if (decision !== "approve" && !reason.trim()) {
      setReasonMissing(true);
      reasonRef.current?.focus();
      return;
    }
    setConfirming(decision);
  };

  const decide = (decision: FinalDecision) =>
    act
      .mutateAsync({
        sellerId: review.seller_id,
        decision,
        reason: reason.trim() || null,
        expectedVersion: review.version,
        idempotencyKey: crypto.randomUUID(),
      })
      .then(
        () => {
          onDone();
          setReason("");
        },
        (e: unknown) => {
          setError(mapError(e));
          throw e;
        },
      );

  const body = (d: FinalDecision) =>
    (t as unknown as (k: string, v: Record<string, string>) => string)(`review.confirm.${d}.body`, {
      name: review.display_name,
    });

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("review.decisionTitle")}</h2>
      <Field
        label={t("review.reason")}
        hint={t("review.reasonHint")}
        error={reasonMissing ? t("review.errors.reasonRequired") : undefined}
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
      {error && confirming === null ? (
        <FormMessage tone="error">{t(`review.errors.${error}` as never)}</FormMessage>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {DECISIONS.map((d) => (
          <ConfirmDialog
            key={d}
            open={confirming === d}
            onOpenChange={(open) => (open ? ask(d) : setConfirming(null))}
            trigger={
              <Button size="lg" variant={d === "approve" ? "default" : "outline"}>
                {t(`review.actions.${d}`)}
              </Button>
            }
            title={t(`review.confirm.${d}.title`)}
            description={body(d)}
            confirmLabel={t(`review.confirm.${d}.action`)}
            pendingLabel={t("review.working")}
            cancelLabel={t("review.cancel")}
            tone={d === "reject" ? "destructive" : "default"}
            onConfirm={() => decide(d)}
            error={error ? t(`review.errors.${error}` as never) : null}
          >
            {d === "approve" && unverified > 0 ? (
              <Alert variant="error">{t("review.confirm.unverified", { count: unverified })}</Alert>
            ) : null}
            {d !== "approve" ? (
              <figure className="space-y-1 rounded-md bg-muted p-3 text-sm">
                <figcaption className="font-medium text-muted-foreground">
                  {t("review.confirm.reasonLabel")}
                </figcaption>
                <blockquote className="whitespace-pre-wrap">{reason.trim()}</blockquote>
              </figure>
            ) : null}
          </ConfirmDialog>
        ))}
      </div>
    </Card>
  );
}

/** The back link above the h1: to the queue, with its tab (wave 1 T8). */
function BackToQueue() {
  const t = useTranslations("onboarding");
  return (
    <AdminBack to="/kyc" search={listSearchFor("/kyc")}>
      {t("review.back")}
    </AdminBack>
  );
}

/** /kyc/$sellerId: one application for the reviewer. Documents are opened through the signed-URL function; decisions need a reason where the database says so. */
export function ReviewView({ sellerId }: { sellerId: string }) {
  const t = useTranslations("onboarding");
  const q = useReview(sellerId);
  const navigate = useNavigate();
  const statusLabel = useSellerStatusLabel();
  const [done, setDone] = useState(false);
  const showSkeleton = useDelayed(q.isPending);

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
            title={t("review.notFound")}
            hint={t("review.notFoundHint")}
            backTo="/kyc"
            backSearch={listSearchFor("/kyc")}
            backLabel={t("review.back")}
          />
        ) : (
          <DeskLoadError
            headingLevel={1}
            title={t("review.loadError")}
            onRetry={() => void q.refetch()}
            retrying={q.isRefetching}
          />
        )}
      </AdminMain>
    );
  }
  if (q.isPending) {
    return (
      <AdminPage narrow title={t("review.pageTitle")} back={<BackToQueue />}>
        <div className={showSkeleton ? "space-y-3" : "invisible space-y-3"} aria-busy="true">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      </AdminPage>
    );
  }

  const review = q.data;
  const pending = review.status === "kyc_pending";
  const reviewable = pending && !review.own_application;
  const status = statusLabel(review.status);
  return (
    <AdminPage
      narrow
      title={review.display_name}
      back={<BackToQueue />}
      meta={
        <>
          <StatusChip
            machine="seller"
            status={review.status}
            label={status}
            fallbackLabel={t("review.statusOther")}
          />
          {review.created_by_is_agent ? (
            <span className="inline-flex rounded-md border border-border bg-muted px-2 py-0.5 text-sm">
              {t("kyc.agent")}
            </span>
          ) : null}
        </>
      }
    >
      <div className="space-y-4">
        {review.own_application ? <Alert variant="info">{t("review.own")}</Alert> : null}
        {!pending ? <Alert variant="info">{t("review.notPending")}</Alert> : null}
        {pending ? <MissingInfo review={review} /> : null}
        <Details review={review} />
        <BankAndPickup review={review} />
        <PrecheckPanel sellerId={review.seller_id} />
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
            onDone={(kind) =>
              void (kind === "delete"
                ? navigate({ to: "/kyc", search: listSearchFor("/kyc") as never })
                : q.refetch())
            }
          />
        ) : null}
      </div>
    </AdminPage>
  );
}
