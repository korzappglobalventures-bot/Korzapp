import { GST_STATES } from "@korza/shared";
import {
  Alert,
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
  StatusChip,
  buttonVariants,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { ApplicationApiError } from "./api";
import { ApplicationActions } from "./application-actions";
import { useApplication } from "./hooks";
import type { Application } from "./schema";
import { trackerSteps } from "./steps";

const SEGMENT_LABEL: Record<string, string> = { A: "segmentA", B: "segmentB", C: "segmentC" };

function Tracker({ status }: { status: string }) {
  const t = useTranslations("onboarding");
  const steps = trackerSteps(status);
  return (
    <ol aria-label={t("status.steps.label")} className="space-y-2">
      {steps.map((s, i) => (
        <li key={s.key} className="flex min-h-11 items-center gap-3">
          <span
            aria-hidden="true"
            className={`flex size-6 items-center justify-center rounded-full border text-xs ${
              s.state === "done"
                ? "border-success bg-success/15"
                : s.state === "failed"
                  ? "border-destructive bg-destructive/15 text-destructive"
                  : s.state === "current"
                    ? "border-primary bg-primary/15"
                    : "border-border"
            }`}
          >
            {/* A draft's current step shows its number, not a filled dot that reads as "done". */}
            {s.state === "done"
              ? "✓"
              : s.state === "failed"
                ? "✕"
                : s.state === "current"
                  ? i + 1
                  : ""}
          </span>
          <span
            className={
              s.state === "todo"
                ? "text-muted-foreground"
                : s.state === "failed"
                  ? "font-medium text-destructive"
                  : "font-medium"
            }
          >
            {t(`status.steps.${s.label}` as never)}
          </span>
          <span className="sr-only">
            {s.state === "done"
              ? t("status.steps.done")
              : s.state === "failed"
                ? t("status.steps.stopped")
                : s.state === "current"
                  ? t("status.steps.current")
                  : t("status.steps.todo")}
          </span>
        </li>
      ))}
    </ol>
  );
}

// Inside a tinted alert the link takes the text colour (teal on the tint falls short of 4.5:1), underlined.
const nextLink =
  "mt-1 inline-flex min-h-12 items-center font-medium text-foreground underline underline-offset-4";

function Banner({ app }: { app: Application }) {
  const t = useTranslations("onboarding");
  switch (app.status) {
    case "kyc_info_needed":
      return (
        <Alert variant="error">
          <p className="font-medium">{t("status.needsInfoTitle")}</p>
          {app.info_request?.reason ? (
            <p>{t("status.needsInfoReason", { reason: app.info_request.reason })}</p>
          ) : null}
        </Alert>
      );
    case "rejected":
      return (
        <Alert variant="error">
          <p className="font-medium">{t("status.rejectedTitle")}</p>
          {app.decision?.reason ? (
            <p>{t("status.rejectedReason", { reason: app.decision.reason })}</p>
          ) : null}
          <Link to="/support" className={nextLink}>
            {t("status.contactSupport")}
          </Link>
        </Alert>
      );
    case "closed":
      return (
        <Alert variant="error">
          <p className="font-medium">{t("status.closedTitle")}</p>
          <p>{t("status.closedHint")}</p>
          <Link to="/support" className={nextLink}>
            {t("status.contactSupport")}
          </Link>
        </Alert>
      );
    case "approved":
    case "live":
    case "warned":
      return (
        <Alert variant="success">
          <p className="font-medium">{t("status.approvedTitle")}</p>
          <p>{t("status.approvedHint")}</p>
          <div className="flex flex-wrap gap-x-4">
            <Link to="/products/new" className={nextLink}>
              {t("status.addFirstProduct")}
            </Link>
            <Link to="/settings/delivery" className={nextLink}>
              {t("status.deliverySettings")}
            </Link>
          </div>
        </Alert>
      );
    case "kyc_pending":
      return <Alert variant="info">{t("status.inReviewHint")}</Alert>;
    case "applied":
      return <Alert variant="info">{t("status.draftHint")}</Alert>;
    default:
      return null;
  }
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}

function Details({ app }: { app: Application }) {
  const t = useTranslations("onboarding");
  const none = t("status.details.notAdded");
  const state = GST_STATES.find((s) => s.code === app.home_state_code)?.name ?? app.home_state_code;
  const segment = SEGMENT_LABEL[app.tax_segment];
  return (
    <Card className="p-4">
      <h2 className="mb-1 text-base font-semibold">{t("status.details.title")}</h2>
      <dl className="divide-y divide-border">
        <Row label={t("status.details.legalName")} value={app.legal_name ?? none} />
        <Row
          label={t("status.details.segment")}
          value={segment ? t(`create.${segment}` as never) : app.tax_segment}
        />
        <Row label={t("status.details.state")} value={state} />
        {app.tax_segment === "A" ? (
          <Row label={t("status.details.gstin")} value={app.gstin ?? none} />
        ) : null}
        {app.tax_segment === "C" ? (
          <Row label={t("status.details.enrolment")} value={app.enrolment_number ?? none} />
        ) : null}
        <Row label={t("status.details.udyam")} value={app.udyam_number ?? none} />
        <Row
          label={t("status.details.pan")}
          value={app.pan_last4 ? t("status.details.masked", { last4: app.pan_last4 }) : none}
        />
        <Row
          label={t("status.details.pickup")}
          value={
            app.warehouse
              ? [
                  app.warehouse.address["line1"],
                  app.warehouse.address["city"],
                  app.warehouse.pincode,
                ]
                  .filter((x) => typeof x === "string" && x)
                  .join(", ")
              : none
          }
        />
        <Row
          label={t("status.details.bank")}
          value={app.bank ? t("status.details.masked", { last4: app.bank.account_last4 }) : none}
        />
      </dl>
    </Card>
  );
}

function Documents({ app }: { app: Application }) {
  const t = useTranslations("onboarding");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const typeLabel = (type: string) =>
    t.has(`status.documents.types.${type}` as never)
      ? t(`status.documents.types.${type}` as never)
      : type;
  const statusLabel = (status: string) =>
    t.has(`status.documents.status.${status}` as never)
      ? t(`status.documents.status.${status}` as never)
      : status;
  return (
    <Card className="p-4">
      <h2 className="mb-2 text-base font-semibold">{t("status.documents.title")}</h2>
      {app.documents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("status.documents.empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {app.documents.map((d) => (
            <li key={d.id} className="flex min-h-12 items-center justify-between gap-3 py-2">
              <div>
                <p className="font-medium">{typeLabel(d.doc_type)}</p>
                <p className="text-sm text-muted-foreground">
                  {t("status.documents.added", { date: formatDateTime(d.created_at, locale) })}
                </p>
                {d.status === "rejected" && d.reason ? (
                  <p className="text-sm text-destructive">{d.reason}</p>
                ) : null}
              </div>
              <StatusChip
                machine="kyc_document"
                status={d.status}
                label={statusLabel(d.status)}
                fallbackLabel={t("status.statusUnknown")}
                className="shrink-0"
              />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** /onboarding/status: skeleton, error and not-found states, then the tracker, the details and the document list. */
export function ApplicationPage() {
  const t = useTranslations("onboarding");
  const q = useApplication();
  const showSkeleton = useDelayed(q.isPending);

  if (q.isError) {
    const notFound = q.error instanceof ApplicationApiError && q.error.message === "not_found";
    return notFound ? (
      <EmptyState
        title={t("status.notFoundTitle")}
        hint={t("status.notFoundHint")}
        action={
          <Link to="/onboarding" className={buttonVariants({ size: "lg" })}>
            {t("status.createStore")}
          </Link>
        }
      />
    ) : (
      <ErrorState
        title={t("status.loadError")}
        hint={t("status.loadErrorHint")}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  if (q.isPending) {
    return showSkeleton ? (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    ) : null;
  }

  const app = q.data;
  const badge = t.has(`status.badge.${app.status}` as never)
    ? t(`status.badge.${app.status}` as never)
    : undefined;
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-lg font-semibold">{app.display_name}</p>
      <StatusChip
        machine="seller"
        status={app.status}
        label={badge}
        fallbackLabel={t("status.statusUnknown")}
      />
    </div>
  );
  if (app.can_edit) {
    // While the seller can still edit (D5): the step to work on comes first, and what was already added sits in
    // a closed disclosure below it, so a phone shows the form at once instead of about 1,000 px of status.
    return (
      <div className="space-y-4">
        {header}
        <Banner app={app} />
        <ApplicationActions app={app} />
        <details className="group rounded-lg border border-border bg-card">
          <summary className="flex min-h-12 cursor-pointer items-center px-4 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            {t("status.summaryToggle")}
          </summary>
          <div className="space-y-4 px-4 pb-4">
            <Tracker status={app.status} />
            <Details app={app} />
            <Documents app={app} />
          </div>
        </details>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {header}
      <Banner app={app} />
      <Card className="p-4">
        <Tracker status={app.status} />
      </Card>
      <Details app={app} />
      <Documents app={app} />
    </div>
  );
}
