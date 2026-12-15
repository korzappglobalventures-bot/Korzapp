import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Skeleton,
  Textarea,
  buttonVariants,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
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

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}

function useDate() {
  const locale = useLocale();
  return (iso: string | null) =>
    iso
      ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(
          locale === "hi" ? "hi-IN" : "en-IN",
          { dateStyle: "medium" },
        )
      : "";
}

function Summary({ d }: { d: MakerDetail }) {
  const t = useTranslations("adminMaker");
  const date = useDate();
  const none = t("detail.none");
  return (
    <Card className="p-4">
      <dl className="divide-y divide-border">
        <Row label={t("detail.shop")} value={d.seller.shop} />
        <Row label={t("detail.shopStatus")} value={d.seller.status} />
        <Row label={t("detail.method")} value={t(`methods.${d.method}` as never)} />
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
            <p className="text-sm text-muted-foreground">{t("detail.locationNote")}</p>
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

function Decision({ d }: { d: MakerDetail }) {
  const t = useTranslations("adminMaker");
  const review = useReviewMaker(d.id);
  const revoke = useRevokeMaker(d.id);
  const [mode, setMode] = useState<"reject" | "revoke" | null>(null);
  const [reason, setReason] = useState("");
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  // The reason form appears where the button was; move focus into it.
  useEffect(() => {
    if (mode) reasonRef.current?.focus();
  }, [mode]);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [saved, setSaved] = useState<"decision" | "revoked" | null>(null);

  const run = async (fn: () => Promise<unknown>, done: "decision" | "revoked") => {
    setError(null);
    setSaved(null);
    try {
      await fn();
      setMode(null);
      setReason("");
      setSaved(done);
    } catch (e) {
      setError(mapError(e));
    }
  };
  const approve = () =>
    run(
      () =>
        review.mutateAsync({
          id: d.id,
          decision: "approve",
          reason: null,
          expectedVersion: d.version,
          idempotencyKey: crypto.randomUUID(),
        }),
      "decision",
    );
  const confirm = () => {
    if (!reason.trim()) {
      setError("reasonRequired");
      return;
    }
    if (mode === "reject")
      return run(
        () =>
          review.mutateAsync({
            id: d.id,
            decision: "reject",
            reason: reason.trim(),
            expectedVersion: d.version,
            idempotencyKey: crypto.randomUUID(),
          }),
        "decision",
      );
    return run(
      () =>
        revoke.mutateAsync({
          id: d.id,
          reason: reason.trim(),
          expectedVersion: d.version,
          idempotencyKey: crypto.randomUUID(),
        }),
      "revoked",
    );
  };
  const busy = review.isPending || revoke.isPending;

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
      {error && !(mode && error === "reasonRequired") ? (
        <Alert variant="error">{t(`errors.${error}`)}</Alert>
      ) : null}
      {blocked ? (
        <Alert variant="info">
          {d.status === "pending" ? t("decision.cannot") : t("revoke.cannot")}
        </Alert>
      ) : null}
      {canAct && mode === null ? (
        <div className="flex flex-wrap gap-2">
          {d.status === "pending" ? (
            <>
              <Button disabled={busy} onClick={() => void approve()}>
                {t("decision.approve")}
              </Button>
              <Button variant="outline" onClick={() => setMode("reject")}>
                {t("decision.reject")}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setMode("revoke")}>
              {t("revoke.button")}
            </Button>
          )}
        </div>
      ) : null}
      {canAct && d.status === "pending" && mode === null ? (
        <p className="text-sm text-muted-foreground">{t("decision.approveNote")}</p>
      ) : null}
      {mode ? (
        <div className="space-y-2">
          {mode === "revoke" ? <p className="text-sm">{t("revoke.body")}</p> : null}
          <Field
            label={t("decision.reasonLabel")}
            hint={t("decision.reasonHint")}
            error={error === "reasonRequired" ? t("errors.reasonRequired") : undefined}
          >
            {(c) => (
              <Textarea
                {...c}
                ref={reasonRef}
                rows={4}
                value={reason}
                maxLength={2000}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void confirm()}>
              {mode === "reject" ? t("decision.confirmReject") : t("revoke.confirm")}
            </Button>
            <Button variant="outline" onClick={() => setMode(null)}>
              {t("decision.cancel")}
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function History({ d }: { d: MakerDetail }) {
  const t = useTranslations("adminMaker");
  const date = useDate();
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
                  status: t(`detail.status.${h.status}` as never),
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

/** /maker-verifications/$id: the request, its evidence, the decision (approve / reject, or withdraw a valid badge) and the shop's history. */
export function MakerDetailView({ id }: { id: string }) {
  const t = useTranslations("adminMaker");
  const q = useMakerDetail(id);
  const showSkeleton = useDelayed(q.isPending);

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    const notFound = q.error.message === "not_found";
    return (
      <div className="space-y-4">
        <Link to="/maker-verifications" className={buttonVariants({ variant: "outline" })}>
          {t("back")}
        </Link>
        <EmptyState
          role="alert"
          title={notFound ? t("notFoundTitle") : t("errorTitle")}
          hint={notFound ? t("notFoundHint") : forbidden ? t("errorForbidden") : t("errorHint")}
          action={
            forbidden || notFound ? undefined : (
              <Button onClick={() => void q.refetch()}>{t("retry")}</Button>
            )
          }
        />
      </div>
    );
  }
  if (q.isPending) {
    return showSkeleton ? (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    ) : null;
  }
  const d = q.data;
  return (
    <div className="space-y-4">
      <Link to="/maker-verifications" className={buttonVariants({ variant: "outline" })}>
        {t("back")}
      </Link>
      <h2 className="text-lg font-semibold">
        {t(`detail.status.${d.status}` as never)} · {d.seller.shop}
      </h2>
      <Summary d={d} />
      <Evidence d={d} />
      <Decision d={d} />
      <History d={d} />
    </div>
  );
}
