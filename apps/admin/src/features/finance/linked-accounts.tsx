import { Alert, Button, Card, EmptyState, Skeleton, formatDateTime, useDelayed } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import * as api from "./api";
import { mapFinanceError, type FinanceErrorKey } from "./errors";
import { useFinanceAction, useLinkedAccounts } from "./hooks";
import type { LinkedAccount } from "./schema";

// Linked accounts of the payment partner (docs/RAZORPAY-PLAN.md S4, DBSCHEMA C-197). One row per shop. The screen shows states, reasons in plain words and
// field CODES only: the database never returns a provider id, a contact or a bank value, so nothing here can show one.

const STATES = [
  "not_created",
  "creating",
  "awaiting_bank",
  "needs_clarification",
  "under_review",
  "activated",
  "suspended",
  "rejected",
  "failed",
] as const;
const REASONS = [
  "bank_missing",
  "bank_malformed",
  "bank_refused",
  "pan_missing",
  "pan_malformed",
  "pan_not_individual",
  "email_missing",
  "email_conflict",
  "phone_missing",
  "name_missing",
  "address_missing",
  "duplicate_account",
  "provider_needs_info",
  "provider_suspended",
  "provider_rejected",
  "staff_marked",
  "attached_by_staff",
];
const ERRORS = [
  "outcome_unknown",
  "profile_not_configured",
  "decrypt_rate_limited",
  "provider_unavailable",
  "provider_rate_limited",
  "provider_refused",
  "illegal_move",
  "idempotency_conflict",
  "too_many_attempts",
];
const one = (list: string[], code: string | null): string | null =>
  code === null ? null : list.includes(code) ? code : "other";
const RETRYABLE = new Set([
  "not_created",
  "failed",
  "awaiting_bank",
  "needs_clarification",
  "rejected",
]);

const inputClass =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** One small form: a text value, an optional checkbox and a submit. Throws from onSubmit show the mapped error. */
export function ActionForm({
  label,
  submit,
  checkbox,
  min = 3,
  multiline = true,
  onSubmit,
  onCancel,
}: {
  label: string;
  submit: string;
  checkbox?: string | undefined;
  min?: number;
  multiline?: boolean;
  onSubmit: (text: string, checked: boolean) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations("adminFinance");
  const [text, setText] = useState("");
  const [checked, setChecked] = useState(false);
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (text.trim().length < min) {
      setBad(true);
      return;
    }
    setBad(false);
    setBusy(true);
    try {
      await onSubmit(text.trim(), checked);
    } catch (err) {
      setError(mapFinanceError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      onSubmit={(e) => void go(e)}
      noValidate
      className="space-y-2 rounded-md border border-border p-3"
    >
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{label}</span>
        {multiline ? (
          <textarea
            className={inputClass}
            rows={2}
            maxLength={300}
            value={text}
            aria-invalid={bad || undefined}
            onChange={(e) => setText(e.target.value)}
          />
        ) : (
          <input
            className={inputClass}
            type="text"
            maxLength={64}
            value={text}
            aria-invalid={bad || undefined}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {bad ? (
          <span role="alert" className="block text-destructive">
            {t("invalidField")}
          </span>
        ) : null}
      </label>
      {checkbox ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1 size-4"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          <span>{checkbox}</span>
        </label>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? t("working") : submit}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

function Row({ a }: { a: LinkedAccount }) {
  const t = useTranslations("adminFinance");
  const [open, setOpen] = useState<"retry" | "note" | "attach" | null>(null);
  const retry = useFinanceAction(api.retryLinkedAccount);
  const note = useFinanceAction(api.noteLinkedAccount);
  const attach = useFinanceAction(api.attachLinkedAccount);
  const reason = one(REASONS, a.reason);
  const err = one(ERRORS, a.last_error_code);
  const unknownOutcome = a.last_error_code === "outcome_unknown";
  const canAttach = !a.has_account && (a.state === "failed" || a.state === "not_created");
  const close = () => setOpen(null);
  return (
    <Card className="space-y-2 p-4">
      <p className="font-medium">
        {a.seller_name ?? t("linked.unnamedSeller")} · {t(`linked.state.${a.state}` as never)}
      </p>
      <p className="text-sm">{t(`linked.stateHelp.${a.state}` as never)}</p>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        {reason ? (
          <>
            <dt className="text-muted-foreground">{t("linked.reasonLabel")}</dt>
            <dd>{t(`linked.reason.${reason}` as never)}</dd>
          </>
        ) : null}
        {err ? (
          <>
            <dt className="text-muted-foreground">{t("linked.errorLabel")}</dt>
            <dd>{t(`linked.error.${err}` as never)}</dd>
          </>
        ) : null}
        {a.requirements.length > 0 ? (
          <>
            <dt className="text-muted-foreground">{t("linked.requirementsLabel")}</dt>
            <dd>
              <ul className="list-disc pl-4">
                {a.requirements.map((r) => (
                  <li key={`${r.field}:${r.code}`} className="break-all">
                    {r.field} · {r.code}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        ) : null}
        {a.cooling_until && new Date(a.cooling_until) > new Date() ? (
          <>
            <dt className="text-muted-foreground">{t("linked.coolingLabel")}</dt>
            <dd>{formatDateTime(a.cooling_until, "en")}</dd>
          </>
        ) : null}
        {a.staff_note ? (
          <>
            <dt className="text-muted-foreground">{t("linked.noteLabel")}</dt>
            <dd className="break-words">{a.staff_note}</dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">{t("linked.bankLabel")}</dt>
        <dd>{a.has_verified_bank ? t("linked.bankVerified") : t("linked.bankMissing")}</dd>
        <dt className="text-muted-foreground">{t("linked.updatedLabel")}</dt>
        <dd>{formatDateTime(a.updated_at, "en")}</dd>
      </dl>
      {unknownOutcome ? <Alert variant="error">{t("linked.unknownWarning")}</Alert> : null}
      {open === null ? (
        <div className="flex flex-wrap gap-2">
          {RETRYABLE.has(a.state) ? (
            <Button type="button" variant="ghost" onClick={() => setOpen("retry")}>
              {t("linked.retry")}
            </Button>
          ) : null}
          {a.state !== "not_created" && a.state !== "creating" ? (
            <Button type="button" variant="ghost" onClick={() => setOpen("note")}>
              {t("linked.note")}
            </Button>
          ) : null}
          {canAttach ? (
            <Button type="button" variant="ghost" onClick={() => setOpen("attach")}>
              {t("linked.attach")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {open === "retry" ? (
        <ActionForm
          label={t("linked.retryReason")}
          submit={t("linked.retry")}
          {...(unknownOutcome ? { checkbox: t("linked.confirmAbsent") } : {})}
          onCancel={close}
          onSubmit={async (text, checked) => {
            await retry.mutateAsync({
              sellerId: a.seller_id,
              reason: text,
              version: a.version,
              confirmAbsent: checked,
            });
            close();
          }}
        />
      ) : null}
      {open === "note" ? (
        <ActionForm
          label={t("linked.noteField")}
          submit={t("linked.saveNote")}
          checkbox={
            a.state === "needs_clarification" ? undefined : t("linked.markNeedsClarification")
          }
          onCancel={close}
          onSubmit={async (text, checked) => {
            await note.mutateAsync({
              sellerId: a.seller_id,
              note: text,
              markNeedsClarification: checked,
              version: a.version,
            });
            close();
          }}
        />
      ) : null}
      {open === "attach" ? (
        <ActionForm
          label={t("linked.attachField")}
          submit={t("linked.attach")}
          min={3}
          multiline={false}
          onCancel={close}
          onSubmit={async (text) => {
            await attach.mutateAsync({
              sellerId: a.seller_id,
              paAccountId: text,
              reason: t("linked.attachReason"),
              version: a.version,
            });
            close();
          }}
        />
      ) : null}
    </Card>
  );
}

/** Admin Finance "Linked accounts" tab: which shops can take prepaid orders, what each one is waiting for, and the few things staff may do. */
export function LinkedAccounts() {
  const t = useTranslations("adminFinance");
  const [state, setState] = useState<string>("");
  const q = useLinkedAccounts(state === "" ? null : state);
  const show = useDelayed(q.isPending);
  const first = q.data?.pages[0];
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("linked.intro")}</p>
      {first && !first.route_in_force ? (
        <Alert variant="info">{t("linked.notInForce")}</Alert>
      ) : null}
      {first && first.route_in_force && !first.enabled ? (
        <Alert variant="info">{t("linked.jobOff")}</Alert>
      ) : null}
      <label className="block max-w-xs space-y-1 text-sm">
        <span className="font-medium">{t("linked.filter")}</span>
        <select className={inputClass} value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">{t("linked.allStates")}</option>
          {STATES.map((s) => (
            <option key={s} value={s}>
              {t(`linked.state.${s}` as never)}
              {first?.counts[s] ? ` (${first.counts[s]})` : ""}
            </option>
          ))}
        </select>
      </label>
      {q.isError ? (
        <EmptyState
          role="alert"
          title={t("errorTitle")}
          action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
        />
      ) : q.isPending ? (
        show ? (
          <Skeleton className="h-32 w-full" />
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={t("linked.empty")} />
      ) : (
        items.map((a) => <Row key={a.seller_id} a={a} />)
      )}
      {q.hasNextPage ? (
        <Button type="button" variant="ghost" onClick={() => void q.fetchNextPage()}>
          {t("linked.more")}
        </Button>
      ) : null}
    </div>
  );
}
