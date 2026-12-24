import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Skeleton,
  StatusChip,
  Textarea,
  formatDate,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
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
import { fetchEvidenceUrl } from "./api";
import { useMakerDetail, useReviewMaker, useRevokeMaker } from "./hooks";
import type { MakerDetail } from "./schema";
type ErrorKey =
  | "network"
  | "forbidden"
  | "stale"
  | "notReviewable"
  | "notRevocable"
  | "makerChecker"
  | "reasonRequired"
  | "configMissing"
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
    case "not_revocable":
      return "notRevocable";
    case "maker_checker":
      return "makerChecker";
    case "reason_required":
    case "invalid_input":
      return "reasonRequired";
    case "config_missing":
      return "configMissing";
    case "view_failed":
      return "viewFailed";
  }
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}

function useDate() {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (iso: string | null) => (iso ? formatDate(iso, locale) : "");
}

function Summary({ d }: { d: MakerDetail }) {
  const t = useTranslations("adminMaker");
  const o = useTranslations("orders");
  const date = useDate();
  const none = t("detail.none");
  const shopStatus = o.has(`status.seller.${d.seller.status}` as never)
    ? o(`status.seller.${d.seller.status}` as never)
    : humaniseCode(d.seller.status);
  return (
    <Card className="p-4">
      <dl className="divide-y divide-border">
        <Row label={t("detail.shop")} value={d.seller.shop} />
        <Row
          label={t("detail.shopStatus")}
          value={<StatusChip machine="seller" status={d.seller.status} label={shopStatus} />}
        />
        <Row
          label={t("detail.method")}
          value={
            t.has(`methods.${d.method}` as never)
              ? t(`methods.${d.method}` as never)
              : t("methods.other")
          }
        />
        <Row label={t("detail.requested")} value={date(d.requested_at)} />
        {d.decided_at ? <Row label={t("detail.decided")} value={date(d.decided_at)} /> : null}
        {d.badge_valid_to ? (
          <Row label={t("detail.badgeUntil")} value={date(d.badge_valid_to)} />
        ) : null}
        <Row label={t("detail.note")} value={d.note ?? none} />
        {d.reason ? <Row label={t("detail.reason")} value={d.reason} /> : null}
      </dl>
    </Card>
  );
}

function Evidence({ d }: { d: MakerDetail }) {
  const t = useTranslations("adminMaker");
  const [error, setError] = useState<ErrorKey | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  const open = async (index: number) => {
    setError(null);
    setOpening(index);
    try {
      window.open(await fetchEvidenceUrl(d.id, index), "_blank", "noopener,noreferrer");
    } catch (e) {
      setError(mapError(e));
    } finally {
      setOpening(null);
    }
  };
  const loc = d.location;
  const place = loc
    ? loc.accuracy_m != null
      ? t("detail.locationValue", {
          lat: loc.lat,
          lng: loc.lng,
          accuracy: Math.round(loc.accuracy_m),
        })
      : `${loc.lat}, ${loc.lng}`
    : null;
  return (
    <Card className="space-y-4 p-4">
      <h2 className="text-base font-semibold">{t("detail.evidenceTitle")}</h2>
      {error ? <Alert variant="error">{t(`errors.${error}`)}</Alert> : null}
      {d.photos === 0 ? (
        <p className="text-sm text-muted-foreground">{t("detail.photosNone")}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {Array.from({ length: d.photos }, (_, i) => (
            <li key={i}>
              <Button variant="outline" disabled={opening === i} onClick={() => void open(i)}>
                {t("detail.photo", { n: i + 1 })}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{t("detail.locationTitle")}</h3>
        {place ? (
          <>
            <p className="tabular-nums">{place}</p>
            <p className="max-w-prose text-sm text-muted-foreground">{t("detail.locationNote")}</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("detail.locationNone")}</p>
        )}
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{t("detail.videoTitle")}</h3>
        {d.video_link ? (
          <>
            {/* Shown as text with its domain; never auto-played or auto-opened. */}
            <p className="break-all text-sm">{d.video_link.url}</p>
            <a
              href={d.video_link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t("detail.videoOpen", { host: d.video_link.host ?? "" })}
            </a>
            <p className="text-sm text-muted-foreground">{t("detail.videoNote")}</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("detail.videoNone")}</p>
        )}
      </div>
    </Card>
  );
}

type Mode = "reject" | "revoke";

function Decision({ d }: { d: MakerDetail }) {
  const t = useTranslations("adminMaker");
  const review = useReviewMaker(d.id);
  const revoke = useRevokeMaker(d.id);
  const [mode, setMode] = useState<Mode | null>(null);
  const [reason, setReason] = useState("");
  const [reasonMissing, setReasonMissing] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [saved, setSaved] = useState<"decision" | "revoked" | null>(null);

  const approve = async () => {
    setError(null);
    setSaved(null);
    try {
      await review.mutateAsync({
        id: d.id,
        decision: "approve",
        reason: null,
        expectedVersion: d.version,
        idempotencyKey: crypto.randomUUID(),
      });
      setSaved("decision");
    } catch (e) {
      setError(mapError(e));
    }
  };

  const openDialog = (m: Mode) => {
    setError(null);
    setSaved(null);
    setReason("");
    setReasonMissing(false);
    setMode(m);
  };

  // Returns a promise: ConfirmDialog stays open and busy while it runs, and stays open when it throws.
  const confirm = async () => {
    setError(null);
    const why = reason.trim();
    if (!why) {
      setReasonMissing(true);
      requestAnimationFrame(() => reasonRef.current?.focus());
      throw new Error("reason_required");
    }
    setReasonMissing(false);
    try {
      if (mode === "reject") {
        await review.mutateAsync({
          id: d.id,
          decision: "reject",
          reason: why,
          expectedVersion: d.version,
          idempotencyKey: crypto.randomUUID(),
        });
      } else {
        await revoke.mutateAsync({
          id: d.id,
          reason: why,
          expectedVersion: d.version,
          idempotencyKey: crypto.randomUUID(),
        });
      }
    } catch (e) {
      setError(mapError(e));
      throw e;
    }
    setSaved(mode === "reject" ? "decision" : "revoked");
    setMode(null);
    setReason("");
  };

  const canAct =
    (d.status === "pending" && d.can_decide) || (d.status === "passed" && d.can_revoke);
  const blocked =
    (d.status === "pending" && !d.can_decide) || (d.status === "passed" && !d.can_revoke);

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("decision.title")}</h2>
      {saved ? (
        <Alert variant="success">
          {saved === "revoked" ? t("revoke.saved") : t("decision.saved")}
        </Alert>
      ) : null}
      {error && mode === null ? <Alert variant="error">{t(`errors.${error}`)}</Alert> : null}
      {blocked ? (
        <Alert variant="info">
          {d.status === "pending" ? t("decision.cannot") : t("revoke.cannot")}
        </Alert>
      ) : null}
      {canAct ? (
        <div className="flex flex-wrap gap-2">
          {d.status === "pending" ? (
            <>
              <Button loading={review.isPending && mode === null} onClick={() => void approve()}>
                {t("decision.approve")}
              </Button>
              <Button variant="outline" onClick={() => openDialog("reject")}>
                {t("decision.reject")}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => openDialog("revoke")}>
              {t("revoke.button")}
            </Button>
          )}
        </div>
      ) : null}
      {canAct && d.status === "pending" ? (
        <p className="text-sm text-muted-foreground">{t("decision.approveNote")}</p>
      ) : null}
      <ConfirmDialog
        open={mode !== null}
        onOpenChange={(o) => {
          if (!o) {
            setMode(null);
            setError(null);
          }
        }}
        tone="destructive"
        title={mode === "revoke" ? t("revoke.title") : t("decision.rejectTitle")}
        description={mode === "revoke" ? t("revoke.body") : t("decision.rejectBody")}
        confirmLabel={mode === "revoke" ? t("revoke.confirm") : t("decision.confirmReject")}
        cancelLabel={t("decision.cancel")}
        pending={review.isPending || revoke.isPending}
        error={error ? t(`errors.${error}`) : null}
        onConfirm={confirm}
      >
        <Field
          label={t("decision.reasonLabel")}
          hint={mode === "revoke" ? t("revoke.reasonHint") : t("decision.reasonHint")}
          required
          error={reasonMissing ? t("errors.reasonRequired") : undefined}
        >
          {(c) => (
            <Textarea
              {...c}
              ref={reasonRef}
              rows={4}
              // The dialog exists to take this reason: focus starts here, not on Cancel (DESIGN 3.7).
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              value={reason}
              maxLength={2000}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
      </ConfirmDialog>
    </Card>
  );
}

function History({ d }: { d: MakerDetail }) {
  const t = useTranslations("adminMaker");
  const date = useDate();
  const statusText = useStatusText();
  return (
    <Card className="p-4">
      <h2 className="mb-2 text-base font-semibold">{t("detail.historyTitle")}</h2>
      {d.history.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("detail.historyNone")}</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {d.history.map((h) => (
            <li key={h.id}>
              <Link
                to="/maker-verifications/$id"
                params={{ id: h.id }}
                className="inline-flex min-h-11 items-center underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {t("detail.historyLine", {
                  status: statusText(h.status),
                  date: date(h.requested_at),
                })}
              </Link>
              {h.reason ? <span className="text-muted-foreground"> · {h.reason}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function useStatusText() {
  const t = useTranslations("adminMaker");
  return (status: string): string =>
    t.has(`detail.status.${status}` as never)
      ? t(`detail.status.${status}` as never)
      : humaniseCode(status);
}

/** /maker-verifications/$id: the request, its evidence, the decision (approve / reject, or withdraw a valid badge) and the shop's history. */
export function MakerDetailView({ id }: { id: string }) {
  const t = useTranslations("adminMaker");
  const q = useMakerDetail(id);
  const statusText = useStatusText();
  const showSkeleton = useDelayed(q.isPending);
  const back = (
    <AdminBack to="/maker-verifications" search={listSearchFor("/maker-verifications")}>
      {t("back")}
    </AdminBack>
  );

  if (q.isError && !q.data) {
    const notFound = q.error.message === "not_found";
    return (
      <AdminMain narrow>
        {isForbidden(q.error) ? (
          <DeskForbidden headingLevel={1} />
        ) : notFound ? (
          <DeskNotFound
            headingLevel={1}
            title={t("notFoundTitle")}
            hint={t("notFoundHint")}
            backTo="/maker-verifications"
            backLabel={t("back")}
            backSearch={listSearchFor("/maker-verifications")}
          />
        ) : (
          <>
            {back}
            <DeskLoadError
              headingLevel={1}
              title={t("detail.errorTitle")}
              onRetry={() => void q.refetch()}
              retrying={q.isFetching}
            />
          </>
        )}
      </AdminMain>
    );
  }
  if (q.isPending) {
    return (
      <AdminPage title={t("detail.title")} back={back} narrow>
        <div className="space-y-3" aria-busy="true">
          {showSkeleton ? (
            <>
              <Skeleton className="h-64 w-full" />
              <Skeleton className="h-56 w-full" />
            </>
          ) : null}
        </div>
      </AdminPage>
    );
  }
  const d = q.data;
  return (
    <AdminPage
      title={d.seller.shop}
      back={back}
      description={t("detail.subtitle", { status: statusText(d.status) })}
      narrow
    >
      <Summary d={d} />
      <Evidence d={d} />
      <Decision d={d} />
      <History d={d} />
    </AdminPage>
  );
}
