import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Input,
  Skeleton,
  Tabs,
  Textarea,
  formatDateTime,
} from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { useDecideSubscription, usePlans, useQueue, useRecordPayment, useSavePlan } from "./hooks";
import { mapSubscriptionsError } from "./model";
import {
  BILLING_PERIODS,
  SUBSCRIPTION_STATUSES,
  type BillingPeriod,
  type Plan,
  type QueueItem,
  type SubscriptionStatus,
} from "./schema";

const REASON_MAX = 500;

function ErrorLine({ error }: { error: unknown }) {
  const t = useTranslations("adminSubscriptions");
  if (!error) return null;
  return <Alert variant="error">{t(`errors.${mapSubscriptionsError(error)}`)}</Alert>;
}

function StatusBadge({ status }: { status: SubscriptionStatus }) {
  const t = useTranslations("adminSubscriptions");
  const tone: Record<SubscriptionStatus, string> = {
    pending_payment: "border-amber-300 bg-amber-50 text-amber-900",
    awaiting_approval: "border-sky-300 bg-sky-50 text-sky-900",
    active: "border-emerald-300 bg-emerald-50 text-emerald-900",
    rejected: "border-rose-300 bg-rose-50 text-rose-900",
    expired: "border-border bg-muted text-muted-foreground",
  };
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${tone[status]}`}
    >
      {t(`statuses.${status}`)}
    </span>
  );
}

/** Create or edit a plan. The admin sets the real price; nothing here is invented. */
function PlanForm({ plan, onDone }: { plan: Plan | null; onDone: () => void }) {
  const t = useTranslations("adminSubscriptions");
  const save = useSavePlan();
  const [name, setName] = useState(plan?.name ?? "");
  const [rupees, setRupees] = useState(plan ? String(plan.price_paise / 100) : "");
  const [period, setPeriod] = useState<BillingPeriod>(plan?.billing_period ?? "monthly");
  const [active, setActive] = useState(plan?.active ?? true);
  const [showErrors, setShowErrors] = useState(false);

  const nameBad = name.trim().length < 2 || name.trim().length > 80;
  const paise = Math.round(Number(rupees) * 100);
  const priceBad = !Number.isFinite(paise) || paise <= 0;

  const submit = () => {
    if (nameBad || priceBad) {
      setShowErrors(true);
      return;
    }
    save.mutate(
      {
        id: plan?.id ?? null,
        name: name.trim(),
        pricePaise: paise,
        billingPeriod: period,
        active,
        expectedVersion: plan?.version ?? null,
      },
      { onSuccess: onDone },
    );
  };

  return (
    <div className="space-y-3 rounded-md border border-border p-3">
      <Field
        label={t("plans.nameLabel")}
        error={showErrors && nameBad ? t("plans.nameInvalid") : undefined}
        required
      >
        {(c) => <Input {...c} value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field
        label={t("plans.priceLabel")}
        hint={t("plans.priceHint")}
        error={showErrors && priceBad ? t("plans.priceInvalid") : undefined}
        required
      >
        {(c) => (
          <Input
            {...c}
            inputMode="decimal"
            value={rupees}
            onChange={(e) => setRupees(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("plans.periodLabel")} required>
        {(c) => (
          <select
            {...c}
            className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
            value={period}
            onChange={(e) => setPeriod(e.target.value as BillingPeriod)}
          >
            {BILLING_PERIODS.map((p) => (
              <option key={p} value={p}>
                {t(`plans.periods.${p}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="h-4 w-4"
        />
        {t("plans.activeLabel")}
      </label>
      <ErrorLine error={save.error} />
      <div className="flex gap-2">
        <Button onClick={submit} disabled={save.isPending}>
          {t(plan ? "plans.save" : "plans.create")}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}

function PlansPanel() {
  const t = useTranslations("adminSubscriptions");
  const locale = useLocale() as "en" | "hi";
  const plans = usePlans();
  const [editing, setEditing] = useState<Plan | "new" | null>(null);

  if (plans.isLoading) return <Skeleton className="h-64 w-full" />;
  if (plans.isError)
    return (
      <DeskQueryError
        error={plans.error}
        title={t("plans.loadError")}
        onRetry={() => void plans.refetch()}
        retrying={plans.isFetching}
      />
    );

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("plans.intro")}</p>
      {(plans.data ?? []).map((p) =>
        editing !== "new" && editing?.id === p.id ? (
          <PlanForm key={p.id} plan={p} onDone={() => setEditing(null)} />
        ) : (
          <Card key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
            <div>
              <p className="font-medium">
                {p.name}{" "}
                {p.active ? null : (
                  <span className="text-muted-foreground">({t("plans.inactive")})</span>
                )}
              </p>
              <p className="text-sm text-muted-foreground">
                {formatPaise(p.price_paise, locale)} / {t(`plans.periods.${p.billing_period}`)}
              </p>
            </div>
            <Button variant="outline" onClick={() => setEditing(p)}>
              {t("plans.edit")}
            </Button>
          </Card>
        ),
      )}
      {editing === "new" ? (
        <PlanForm plan={null} onDone={() => setEditing(null)} />
      ) : (
        <Button variant="outline" onClick={() => setEditing("new")}>
          {t("plans.create")}
        </Button>
      )}
    </div>
  );
}

function RecordPaymentDialog({ item, onClose }: { item: QueueItem; onClose: () => void }) {
  const t = useTranslations("adminSubscriptions");
  const record = useRecordPayment();
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const refBad = !/^[A-Za-z0-9]{6,30}$/.test(reference.trim());
  const reasonBad = reason.trim().length < 3;

  return (
    <ConfirmDialog
      open
      onOpenChange={(next) => (!next ? onClose() : undefined)}
      title={t("queue.recordTitle", { shop: item.seller_name })}
      description={t("queue.recordBody")}
      confirmLabel={t("queue.record")}
      cancelLabel={t("cancel")}
      pending={record.isPending}
      error={record.error ? t(`errors.${mapSubscriptionsError(record.error)}`) : null}
      onConfirm={() => {
        if (refBad || reasonBad) {
          setShowErrors(true);
          return;
        }
        record.mutate(
          { subscriptionId: item.id, reference: reference.trim(), reason: reason.trim() },
          { onSuccess: onClose },
        );
      }}
    >
      <Field
        label={t("queue.referenceLabel")}
        hint={t("queue.referenceHint")}
        error={showErrors && refBad ? t("queue.referenceInvalid") : undefined}
        required
      >
        {(c) => <Input {...c} value={reference} onChange={(e) => setReference(e.target.value)} />}
      </Field>
      <Field
        label={t("queue.reasonLabel")}
        error={showErrors && reasonBad ? t("queue.reasonInvalid") : undefined}
        required
      >
        {(c) => (
          <Textarea
            {...c}
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

function DecideDialog({
  item,
  decision,
  onClose,
}: {
  item: QueueItem;
  decision: "approve" | "reject";
  onClose: () => void;
}) {
  const t = useTranslations("adminSubscriptions");
  const decide = useDecideSubscription();
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const reasonBad = decision === "reject" && reason.trim().length < 3;

  return (
    <ConfirmDialog
      open
      onOpenChange={(next) => (!next ? onClose() : undefined)}
      title={t(decision === "approve" ? "queue.approveTitle" : "queue.rejectTitle", {
        shop: item.seller_name,
      })}
      description={t(decision === "approve" ? "queue.approveBody" : "queue.rejectBody")}
      confirmLabel={t(decision === "approve" ? "queue.approve" : "queue.reject")}
      cancelLabel={t("cancel")}
      tone={decision === "reject" ? "destructive" : "default"}
      pending={decide.isPending}
      error={decide.error ? t(`errors.${mapSubscriptionsError(decide.error)}`) : null}
      onConfirm={() => {
        if (reasonBad) {
          setShowErrors(true);
          return;
        }
        decide.mutate(
          {
            subscriptionId: item.id,
            decision,
            reason: reason.trim() || null,
            expectedVersion: item.version,
          },
          { onSuccess: onClose },
        );
      }}
    >
      <Field
        label={t("queue.reasonLabel")}
        hint={decision === "reject" ? undefined : t("queue.reasonOptionalHint")}
        error={showErrors && reasonBad ? t("queue.reasonInvalid") : undefined}
        required={decision === "reject"}
      >
        {(c) => (
          <Textarea
            {...c}
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

function QueueRow({
  item,
  canRecord,
  canDecide,
}: {
  item: QueueItem;
  canRecord: boolean;
  canDecide: boolean;
}) {
  const t = useTranslations("adminSubscriptions");
  const locale = useLocale() as "en" | "hi";
  const [dialog, setDialog] = useState<null | "record" | "approve" | "reject">(null);

  return (
    <Card className="space-y-2 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{item.seller_name}</p>
          <p className="text-sm text-muted-foreground">
            {item.plan_name} · {formatPaise(item.amount_paise, locale)} /{" "}
            {t(`plans.periods.${item.billing_period}`)}
          </p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {t("queue.requestedAt", { when: formatDateTime(item.created_at, locale) })}
          </p>
          {item.reference ? (
            <p className="text-xs text-muted-foreground">
              {t("queue.reference", { ref: item.reference })}
            </p>
          ) : null}
          {item.period_end ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              {t("queue.periodEnd", { when: formatDateTime(item.period_end, locale) })}
            </p>
          ) : null}
          {item.decision_reason ? (
            <p className="text-xs text-muted-foreground">{item.decision_reason}</p>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-2">
          <StatusBadge status={item.status} />
          {item.status === "pending_payment" && canRecord ? (
            <Button variant="outline" onClick={() => setDialog("record")}>
              {t("queue.record")}
            </Button>
          ) : null}
          {item.status === "awaiting_approval" && canDecide ? (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setDialog("approve")}>
                {t("queue.approve")}
              </Button>
              <Button variant="outline" onClick={() => setDialog("reject")}>
                {t("queue.reject")}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
      {dialog === "record" ? (
        <RecordPaymentDialog item={item} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "approve" || dialog === "reject" ? (
        <DecideDialog item={item} decision={dialog} onClose={() => setDialog(null)} />
      ) : null}
    </Card>
  );
}

function QueuePanel() {
  const t = useTranslations("adminSubscriptions");
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const queue = useQueue(status);

  if (queue.isLoading) return <Skeleton className="h-64 w-full" />;
  if (queue.isError)
    return (
      <DeskQueryError
        error={queue.error}
        title={t("queue.loadError")}
        onRetry={() => void queue.refetch()}
        retrying={queue.isFetching}
      />
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("queue.filterLabel")}>
        <Button variant={status === null ? "default" : "outline"} onClick={() => setStatus(null)}>
          {t("queue.statusAll")}
        </Button>
        {SUBSCRIPTION_STATUSES.map((s) => (
          <Button
            key={s}
            variant={status === s ? "default" : "outline"}
            onClick={() => setStatus(s)}
          >
            {t(`statuses.${s}`)}
          </Button>
        ))}
      </div>
      {queue.data && queue.data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("queue.empty")}</p>
      ) : null}
      <div className="space-y-3">
        {(queue.data?.items ?? []).map((item) => (
          <QueueRow
            key={item.id}
            item={item}
            canRecord={queue.data!.can_record}
            canDecide={queue.data!.can_decide}
          />
        ))}
      </div>
    </div>
  );
}

export function SubscriptionsView() {
  const t = useTranslations("adminSubscriptions");
  const [tab, setTab] = useState<"plans" | "queue">("queue");
  return (
    <Tabs
      label={t("title")}
      tabs={[
        { value: "queue", label: t("tabs.queue") },
        { value: "plans", label: t("tabs.plans") },
      ]}
      value={tab}
      onValueChange={(v) => setTab(v as "plans" | "queue")}
    >
      {tab === "queue" ? <QueuePanel /> : null}
      {tab === "plans" ? <PlansPanel /> : null}
    </Tabs>
  );
}
