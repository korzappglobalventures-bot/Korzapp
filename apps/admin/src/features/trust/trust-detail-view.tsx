import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Skeleton,
  StatusChip,
  Textarea,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { useRef, useState } from "react";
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
import type { TrustAction } from "./api";
import { trustErrorKey } from "./errors";
import { useActOnCase, useTrustCase } from "./hooks";
import type { TrustDetail } from "./schema";

const DASH = "—";

/** Acts that take something away from the customer or close the case: red confirm (wave 1 T2). */
const DESTRUCTIVE: ReadonlySet<TrustAction> = new Set(["freeze_cod", "suspend_reviews", "dismiss"]);

function Row({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium tabular-nums">{value}</dd>
    </div>
  );
}

/** Which actions the case offers now: only what changes something (the database refuses the rest). */
function actionsFor(c: TrustDetail): TrustAction[] {
  if (c.status === "dismissed") return [];
  return [
    ...(c.status === "open" ? (["flag"] as const) : []),
    c.cod_frozen ? "lift_cod" : "freeze_cod",
    c.reviews_suspended ? "lift_reviews" : "suspend_reviews",
    "dismiss",
  ];
}

function Actions({ c }: { c: TrustDetail }) {
  const t = useTranslations("adminTrust");
  const act = useActOnCase();
  const [asking, setAsking] = useState<TrustAction | null>(null);
  const [note, setNote] = useState("");
  const [bad, setBad] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const actions = actionsFor(c);
  if (actions.length === 0) return <Alert variant="info">{t("detail.closed")}</Alert>;

  const open = (a: TrustAction) => {
    act.reset();
    setNote("");
    setBad(false);
    setAsking(a);
  };
  // A promise: the dialog stays open and busy while it runs, and stays open when it throws.
  const confirm = async () => {
    if (!asking) return;
    if (note.trim().length < 3) {
      setBad(true);
      requestAnimationFrame(() => noteRef.current?.focus());
      throw new Error("note_required");
    }
    setBad(false);
    await act.mutateAsync({ id: c.id, action: asking, note: note.trim(), version: c.version });
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("detail.actions")}</h2>
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <Button key={a} variant="outline" onClick={() => open(a)}>
            {t(`actions.${a}.button` as never)}
          </Button>
        ))}
      </div>
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(o) => {
          if (!o) setAsking(null);
        }}
        tone={asking && DESTRUCTIVE.has(asking) ? "destructive" : "default"}
        title={asking ? t(`actions.${asking}.title` as never) : ""}
        description={asking ? t(`actions.${asking}.body` as never) : ""}
        confirmLabel={asking ? t(`actions.${asking}.confirm` as never) : ""}
        cancelLabel={t("cancel")}
        pending={act.isPending}
        error={act.isError ? t(`errors.${trustErrorKey(act.error)}` as never) : null}
        onConfirm={confirm}
      >
        <Field
          label={t("detail.note")}
          required
          {...(bad ? { error: t("errors.note_required") } : {})}
        >
          {(control) => (
            <Textarea
              {...control}
              ref={noteRef}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
      </ConfirmDialog>
    </Card>
  );
}

/** /trust/$caseId: one case with real counts about the customer, what is switched on, the history and the actions (migration 0206). */
export function TrustDetailView({ caseId }: { caseId: string }) {
  const t = useTranslations("adminTrust");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useTrustCase(caseId);
  const showSkeleton = useDelayed(q.isPending);
  const back = (
    <AdminBack to="/trust" search={listSearchFor("/trust")}>
      {t("detail.back")}
    </AdminBack>
  );
  const label = (group: "type" | "risk" | "status", v: string) =>
    t.has(`${group}.${v}` as never) ? t(`${group}.${v}` as never) : t("unknown");

  if (q.isError && !q.data) {
    const code = q.error.message;
    return (
      <AdminMain narrow>
        {isForbidden(q.error) ? (
          <DeskForbidden headingLevel={1} />
        ) : code === "not_found" ? (
          <DeskNotFound
            headingLevel={1}
            title={t("detail.notFound")}
            hint={t("detail.notFoundHint")}
            backTo="/trust"
            backLabel={t("detail.back")}
            backSearch={listSearchFor("/trust")}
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
  if (q.isPending)
    return (
      <AdminPage title={t("detail.title")} back={back} narrow>
        <div aria-busy="true" className="space-y-3">
          {showSkeleton ? (
            <>
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-40 w-full" />
              <Skeleton className="h-56 w-full" />
            </>
          ) : null}
        </div>
      </AdminPage>
    );
  const c = q.data;

  return (
    <AdminPage
      title={t("detail.heading", { caseNo: c.case_no })}
      back={back}
      narrow
      meta={
        <>
          <StatusChip
            machine="trust_risk"
            status={c.risk_level}
            label={label("risk", c.risk_level)}
          />
          <StatusChip machine="trust_case" status={c.status} label={label("status", c.status)} />
        </>
      }
      description={`${label("type", c.type)} · ${formatDateTime(c.opened_at, locale)}`}
    >
      <Card className="p-4">
        <h2 className="mb-1 text-base font-semibold">{t("detail.customer")}</h2>
        <dl className="divide-y divide-border">
          <Row label={t("detail.name")} value={c.customer_name ?? t("open.noName")} />
          <Row label={t("detail.phone")} value={c.customer_phone ?? DASH} />
        </dl>
      </Card>
      <Card className="p-4">
        <h2 className="mb-1 text-base font-semibold">{t("detail.effects")}</h2>
        <dl className="divide-y divide-border">
          <Row
            label={t("detail.codFrozen")}
            value={c.cod_frozen ? t("detail.on") : t("detail.off")}
          />
          <Row
            label={t("detail.reviewsSuspended")}
            value={c.reviews_suspended ? t("detail.on") : t("detail.off")}
          />
        </dl>
        <p className="mt-2 text-sm text-muted-foreground">{t("detail.effectsNote")}</p>
      </Card>

      <Card className="p-4">
        <h2 className="mb-1 text-base font-semibold">{t("detail.facts")}</h2>
        <dl className="divide-y divide-border">
          <Row label={t("facts.orders")} value={c.facts.orders} />
          <Row label={t("facts.cod_orders")} value={c.facts.cod_orders} />
          <Row label={t("facts.failed_cod_deliveries")} value={c.facts.failed_cod_deliveries} />
          <Row label={t("facts.returns")} value={c.facts.returns} />
          <Row label={t("facts.reviews")} value={c.facts.reviews} />
        </dl>
        <p className="mt-2 text-sm text-muted-foreground">{t("detail.factsNote")}</p>
      </Card>

      <Actions c={c} />

      <Card className="p-4">
        <h2 className="mb-2 text-base font-semibold">{t("detail.history")}</h2>
        <ul className="space-y-2">
          {c.history.map((h, i) => (
            <li key={`${h.at}-${i}`} className="rounded-md border border-border p-2 text-sm">
              <p className="font-medium">
                {t.has(`history.${h.kind}` as never)
                  ? t(`history.${h.kind}` as never)
                  : t("unknown")}
              </p>
              <p className="text-muted-foreground tabular-nums">
                {formatDateTime(h.at, locale)}
                {h.by ? ` · ${h.by}` : ""}
              </p>
              <p>{h.note}</p>
            </li>
          ))}
        </ul>
      </Card>
    </AdminPage>
  );
}
