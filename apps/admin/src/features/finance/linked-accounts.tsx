import {
  Alert,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Field,
  FilterPills,
  Input,
  Skeleton,
  Textarea,
  focusFirstInvalid,
  useDelayed,
} from "@korza/ui";
import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import * as api from "./api";
import { DeskQueryError } from "../shell/admin-page";
import { mapFinanceError, type FinanceErrorKey } from "./errors";
import { FormFooter, useFinanceFormat } from "./form-kit";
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
  const formRef = useRef<HTMLFormElement>(null);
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
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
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
      ref={formRef}
      onSubmit={(e) => void go(e)}
      noValidate
      className="space-y-4 rounded-md border border-border p-4"
    >
      <Field label={label} error={bad ? t("form.tooShort", { min }) : undefined} required>
        {(c) =>
          multiline ? (
            <Textarea
              {...c}
              rows={2}
              maxLength={300}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          ) : (
            <Input {...c} maxLength={64} value={text} onChange={(e) => setText(e.target.value)} />
          )
        }
      </Field>
      {checkbox ? (
        <Checkbox
          label={checkbox}
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
        />
      ) : null}
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <FormFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </Button>
        <Button type="submit" loading={busy}>
          {submit}
        </Button>
      </FormFooter>
    </form>
  );
}

function Row({ a }: { a: LinkedAccount }) {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const [open, setOpen] = useState<"retry" | "note" | "attach" | null>(null);
  const retry = useFinanceAction(api.retryLinkedAccount, "finance.linkedRetried");
  const note = useFinanceAction(api.noteLinkedAccount, "finance.noteAdded");
  const attach = useFinanceAction(api.attachLinkedAccount, "finance.linkedAttached");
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
            <dd>{fmt.when(a.cooling_until)}</dd>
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
        <dd>{fmt.when(a.updated_at)}</dd>
      </dl>
      {unknownOutcome ? <Alert variant="error">{t("linked.unknownWarning")}</Alert> : null}
      {open === null ? (
        <div className="flex flex-wrap gap-2">
          {RETRYABLE.has(a.state) ? (
            <Button type="button" variant="outline" onClick={() => setOpen("retry")}>
              {t("linked.retry")}
            </Button>
          ) : null}
          {a.state !== "not_created" && a.state !== "creating" ? (
            <Button type="button" variant="outline" onClick={() => setOpen("note")}>
              {t("linked.note")}
            </Button>
          ) : null}
          {canAttach ? (
            <Button type="button" variant="outline" onClick={() => setOpen("attach")}>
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
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">{t("linked.intro")}</p>
      {first && !first.route_in_force ? (
        <Alert variant="info">{t("linked.notInForce")}</Alert>
      ) : null}
      {first && first.route_in_force && !first.enabled ? (
        <Alert variant="info">{t("linked.jobOff")}</Alert>
      ) : null}
      <FilterPills
        label={t("linked.filter")}
        options={[
          { value: "", label: t("linked.allStates") },
          ...STATES.map((s) => ({
            value: s,
            label: t(`linked.state.${s}` as never),
            count: first?.counts[s] || undefined,
          })),
        ]}
        value={state}
        onValueChange={setState}
      />
      {q.isError && !q.data ? (
        <DeskQueryError
          error={q.error}
          title={t("loadFailed.linked")}
          onRetry={() => void q.refetch()}
        />
      ) : q.isPending ? (
        show ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <div className="h-48" />
        )
      ) : items.length === 0 ? (
        <EmptyState
          title={state === "" ? t("linked.empty") : t("linked.emptyFiltered")}
          secondaryAction={
            state !== "" ? (
              <Button variant="outline" onClick={() => setState("")}>
                {t("linked.showAll")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        items.map((a) => <Row key={a.seller_id} a={a} />)
      )}
      {q.hasNextPage ? (
        <div className="flex flex-col items-center gap-2">
          {q.isFetchNextPageError ? <Alert variant="error">{t("loadMoreFailed")}</Alert> : null}
          <Button
            type="button"
            variant="outline"
            loading={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            {t("loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
