import {
  Alert,
  Button,
  Card,
  EmptyState,
  Skeleton,
  Textarea,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { mapGrievanceError, type GrievanceErrorKey } from "./errors";
import { OverdueBadges, asLocale } from "./grievance-queue";
import { useGrievanceAction, useGrievanceDetail } from "./hooks";
import type { Detail, GrievanceAction } from "./schema";

/** Target status to the RPC that reaches it. */
const ACTION_FOR: Record<string, GrievanceAction> = {
  acknowledged: "acknowledge",
  investigating: "investigate",
  resolved: "resolve",
  rejected: "reject",
  escalated: "escalate",
};
const ORDER: GrievanceAction[] = ["acknowledge", "investigate", "resolve", "escalate", "reject"];

function Actions({ g }: { g: Detail }) {
  const t = useTranslations("adminGrievance");
  const act = useGrievanceAction();
  const [pending, setPending] = useState<GrievanceAction | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<GrievanceErrorKey | null>(null);
  const [tooShort, setTooShort] = useState(false);

  const legal = g.next
    .map((n) => ({ action: ACTION_FOR[n.to], needsText: n.requires_reason }))
    .filter((n): n is { action: GrievanceAction; needsText: boolean } => !!n.action)
    .sort((a, b) => ORDER.indexOf(a.action) - ORDER.indexOf(b.action));
  if (legal.length === 0) return <Alert variant="info">{t("actions.final")}</Alert>;

  const run = async (action: GrievanceAction, body: string) => {
    setError(null);
    try {
      await act.mutateAsync({ id: g.id, version: g.version, action, text: body });
      setPending(null);
      setText("");
    } catch (e) {
      setError(mapGrievanceError(e));
    }
  };
  const choose = (action: GrievanceAction, needsText: boolean) => {
    setTooShort(false);
    setError(null);
    if (needsText) {
      setPending(action);
      setText("");
    } else void run(action, "");
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!pending) return;
    if (text.trim() === "") {
      setTooShort(true);
      return;
    }
    void run(pending, text.trim());
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("actions.title")}</h2>
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        {legal.map(({ action, needsText }) => (
          <Button
            key={action}
            variant={action === "reject" ? "outline" : "default"}
            disabled={act.isPending}
            aria-pressed={pending === action}
            onClick={() => choose(action, needsText)}
          >
            {t(`actions.${action}` as never)}
          </Button>
        ))}
      </div>
      {pending ? (
        <form onSubmit={submit} noValidate className="space-y-2">
          <label className="block space-y-1 text-sm">
            <span className="font-medium">{t(`actions.textLabel.${pending}` as never)}</span>
            <Textarea
              value={text}
              maxLength={4000}
              aria-invalid={tooShort || undefined}
              onChange={(e) => setText(e.target.value)}
            />
            {tooShort ? <span className="text-destructive">{t("actions.textEmpty")}</span> : null}
          </label>
          <div className="flex gap-2">
            <Button type="submit" disabled={act.isPending}>
              {act.isPending ? t("working") : t("actions.confirm")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setPending(null)}>
              {t("actions.cancel")}
            </Button>
          </div>
        </form>
      ) : null}
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

function Body({ g }: { g: Detail }) {
  const t = useTranslations("adminGrievance");
  const locale = asLocale(useLocale());
  const when = (v: string | null | undefined) => (v ? formatDateTime(v, locale) : t("detail.none"));
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{g.grievance_no}</h2>
          <span className="flex flex-wrap gap-2 text-xs">
            <OverdueBadges ack={g.ack_overdue} resolve={g.resolve_overdue} />
            <span className="rounded-full bg-muted px-2 py-0.5">
              {t(`status.${g.status}` as never)}
            </span>
          </span>
        </div>
        <p className="whitespace-pre-wrap text-sm">{g.description}</p>
        <dl className="grid gap-3 sm:grid-cols-2">
          <Field label={t("detail.complainant")}>
            {g.complainant_name}
            {g.registered ? ` · ${t("detail.registered")}` : ""}
          </Field>
          <Field label={t("detail.contact")}>{g.complainant_contact}</Field>
          <Field label={t("detail.against")}>{t(`against.${g.against_type}` as never)}</Field>
          <Field label={t("detail.source")}>{t(`source.${g.source}` as never)}</Field>
          {g.seller_name ? <Field label={t("detail.seller")}>{g.seller_name}</Field> : null}
          {g.order_no ? <Field label={t("detail.order")}>{g.order_no}</Field> : null}
          {g.nch_reference ? <Field label={t("detail.nch")}>{g.nch_reference}</Field> : null}
        </dl>
        <p className="text-xs text-muted-foreground">{t("detail.auditNote")}</p>
      </Card>

      <Card className="space-y-2 p-4">
        <h2 className="text-base font-semibold">{t("detail.clocks")}</h2>
        <dl className="grid gap-3 sm:grid-cols-2">
          <Field label={t("detail.received")}>{when(g.received_at)}</Field>
          <Field label={t("detail.ackDue")}>{when(g.acknowledge_due_at)}</Field>
          <Field label={t("detail.acknowledged")}>{when(g.acknowledged_at)}</Field>
          <Field label={t("detail.resolveDue")}>{when(g.resolve_due_at)}</Field>
          {g.resolved_at ? <Field label={t("detail.closed")}>{when(g.resolved_at)}</Field> : null}
        </dl>
        <Alert variant="info">
          {g.copy_sent_at
            ? t("detail.copySent", { when: when(g.copy_sent_at) })
            : t("detail.copyNotSent")}
        </Alert>
      </Card>

      {g.resolution ? (
        <Card className="space-y-1 p-4">
          <h2 className="text-base font-semibold">
            {g.status === "rejected" ? t("detail.rejectedReason") : t("detail.resolution")}
          </h2>
          <p className="whitespace-pre-wrap text-sm">{g.resolution}</p>
        </Card>
      ) : null}

      <Actions g={g} />

      {g.trail.length > 0 ? (
        <Card className="space-y-2 p-4">
          <h2 className="text-base font-semibold">{t("detail.trail")}</h2>
          <ol className="space-y-2">
            {g.trail.map((e, i) => (
              <li key={i} className="text-sm">
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(e.at, locale)}
                </span>{" "}
                {t("detail.moved", {
                  from: t(`status.${e.from ?? "received"}` as never),
                  to: t(`status.${e.to ?? "received"}` as never),
                })}
                {e.reason ? (
                  <p className="whitespace-pre-wrap text-muted-foreground">{e.reason}</p>
                ) : null}
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
    </div>
  );
}

export function GrievanceDetail({ grievanceId }: { grievanceId: string }) {
  const t = useTranslations("adminGrievance");
  const q = useGrievanceDetail(grievanceId);
  const showSkeleton = useDelayed(q.isPending);
  return (
    <div className="space-y-4">
      <Link to="/grievance" className="inline-block text-sm underline">
        {t("detail.back")}
      </Link>
      {q.isError ? (
        <EmptyState
          role="alert"
          title={t(
            q.error.message === "forbidden"
              ? "forbidden"
              : q.error.message === "not_found"
                ? "notFound"
                : "errorTitle",
          )}
          action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
        />
      ) : q.isPending ? (
        showSkeleton ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : null
      ) : (
        <Body g={q.data} />
      )}
    </div>
  );
}
