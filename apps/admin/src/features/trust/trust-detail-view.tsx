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
  Field,
  Skeleton,
  StatusChip,
  Textarea,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import type { TrustAction } from "./api";
import { trustErrorKey } from "./errors";
import { useActOnCase, useTrustCase } from "./hooks";
import type { TrustDetail } from "./schema";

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
  const actions = actionsFor(c);
  if (actions.length === 0) return <Alert variant="info">{t("detail.closed")}</Alert>;

  const open = (a: TrustAction) => {
    act.reset();
    setNote("");
    setBad(false);
    setAsking(a);
  };
  const confirm = async () => {
    if (!asking || act.isPending) return;
    if (note.trim().length < 3) {
      setBad(true);
      return;
    }
    try {
      await act.mutateAsync({ id: c.id, action: asking, note: note.trim(), version: c.version });
      setAsking(null);
    } catch {
      /* the error shows in the dialog */
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("detail.actions")}</h2>
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <Button key={a} variant={a === "dismiss" ? "outline" : "default"} onClick={() => open(a)}>
            {t(`actions.${a}.button` as never)}
          </Button>
        ))}
      </div>
      <AlertDialog
        open={asking !== null}
        onOpenChange={(o) => (o || act.isPending ? undefined : setAsking(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {asking ? t(`actions.${asking}.title` as never) : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking ? t(`actions.${asking}.body` as never) : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field
            label={t("detail.note")}
            required
            {...(bad ? { error: t("errors.note_required") } : {})}
          >
            {(control) => (
              <Textarea
                {...control}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {act.isError ? (
            <Alert variant="error">{t(`errors.${trustErrorKey(act.error)}` as never)}</Alert>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={act.isPending}>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={act.isPending}
              onClick={(e) => {
                e.preventDefault();
                void confirm();
              }}
            >
              {act.isPending ? t("working") : t("confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** /trust/$caseId: one case with real counts about the customer, what is switched on, the history and the actions (migration 0206). */
export function TrustDetailView({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const t = useTranslations("adminTrust");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useTrustCase(caseId);
  const showSkeleton = useDelayed(q.isPending);
  const back = (
    <Button variant="outline" onClick={onClose}>
      {t("detail.back")}
    </Button>
  );

  if (q.isError) {
    const code = q.error.message;
    return (
      <EmptyState
        role="alert"
        title={code === "not_found" ? t("detail.notFound") : t("errorTitle")}
        {...(code === "forbidden" ? { hint: t("errors.forbidden") } : {})}
        action={back}
      />
    );
  }
  if (q.isPending)
    return showSkeleton ? <Skeleton className="h-40 w-full" aria-busy="true" /> : null;
  const c = q.data;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{c.case_no}</h1>
          <p className="text-sm text-muted-foreground">
            {t(`type.${c.type}` as never)} · {formatDateTime(c.opened_at, locale)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip
            machine="trust_risk"
            status={c.risk_level}
            label={t(`risk.${c.risk_level}` as never)}
          />
          <StatusChip
            machine="trust_case"
            status={c.status}
            label={t(`status.${c.status}` as never)}
          />
          {back}
        </div>
      </div>

      <Card className="p-4">
        <h2 className="mb-1 text-base font-semibold">{t("detail.customer")}</h2>
        <dl className="divide-y divide-border">
          <Row label={t("detail.name")} value={c.customer_name ?? t("open.noName")} />
          <Row label={t("detail.phone")} value={c.customer_phone ?? "-"} />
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
              <p className="font-medium">{t(`history.${h.kind}` as never)}</p>
              <p className="text-muted-foreground tabular-nums">
                {formatDateTime(h.at, locale)}
                {h.by ? ` · ${h.by}` : ""}
              </p>
              <p>{h.note}</p>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
