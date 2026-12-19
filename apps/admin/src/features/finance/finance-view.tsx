import { formatPaise } from "@korza/shared";
import { Alert, Button, Card, EmptyState, Skeleton, formatDateTime, useDelayed } from "@korza/ui";
import { useId, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import * as api from "./api";
import { mapFinanceError, type FinanceErrorKey } from "./errors";
import {
  useCodAccounts,
  useDepositQueue,
  useFinanceAction,
  useManualRefunds,
  useDeadLetters,
  usePaymentsAlerts,
  usePaymentsOverview,
  useAudit,
  useQueue,
  useSellerFinance,
  useFlashEnabled,
} from "./hooks";
import { GoLive } from "./go-live";
import { LinkedAccounts } from "./linked-accounts";
import { DisputeDesk, Reconciliation } from "./payments-desks";
import { hashOf, isUuid, rupeesToPaise, todayIso } from "./money";
import type {
  ManualRefund,
  PaymentsAlerts,
  PaymentsOverview,
  QueueItem,
  TransferRow,
} from "./schema";

const money = (p: number) => formatPaise(p, "en");

/** The text under a field that failed its check: announced when it appears and tied to the field by id (aria-describedby). */
function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span id={id} role="alert" className="block text-destructive">
      {children}
    </span>
  );
}
const inputClass =
  "h-11 w-full rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

// ---------------------------------------------------------------------------------------------------------
// A small form: every field is a string, `check` returns the names of the invalid ones, `onSubmit` throws to show an error.
type FieldDef = {
  name: string;
  label: string;
  kind?: "text" | "money" | "date" | "select" | "uuid" | "file";
  accept?: string;
  options?: string[];
  optional?: boolean;
  initial?: string;
};

function MiniForm({
  fields,
  submit,
  onSubmit,
  onCancel,
}: {
  fields: FieldDef[];
  submit: string;
  onSubmit: (values: Record<string, string>, files: Record<string, File | null>) => Promise<void>;
  onCancel?: () => void;
}) {
  const t = useTranslations("adminFinance");
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fields.map((f) => [
        f.name,
        f.initial ?? (f.kind === "date" ? todayIso() : (f.options?.[0] ?? "")),
      ]),
    ),
  );
  const [bad, setBad] = useState<string[]>([]);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const errId = (name: string) => `${formId}-${name}-error`;

  const invalid = (f: FieldDef): boolean => {
    if (f.kind === "file") {
      const file = files[f.name];
      return file ? !api.proofExtension(file.type) || file.size > api.PROOF_MAX_BYTES : !f.optional;
    }
    const v = (values[f.name] ?? "").trim();
    if (v === "") return !f.optional;
    if (f.kind === "money") return rupeesToPaise(v) === null || rupeesToPaise(v)! < 1;
    if (f.kind === "date") return !/^\d{4}-\d{2}-\d{2}$/.test(v) || v > todayIso();
    if (f.kind === "uuid") return !isUuid(v);
    return false;
  };
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const b = fields.filter(invalid).map((f) => f.name);
    setBad(b);
    if (b.length > 0) return;
    setBusy(true);
    try {
      await onSubmit(values, files);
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
      {fields.map((f) => (
        <label key={f.name} className="block space-y-1 text-sm">
          <span className="font-medium">{f.label}</span>
          {f.kind === "file" ? (
            <input
              className={inputClass}
              type="file"
              accept={f.accept}
              aria-invalid={bad.includes(f.name) || undefined}
              aria-describedby={bad.includes(f.name) ? errId(f.name) : undefined}
              onChange={(e) => setFiles((x) => ({ ...x, [f.name]: e.target.files?.[0] ?? null }))}
            />
          ) : f.kind === "select" ? (
            <select
              className={inputClass}
              aria-invalid={bad.includes(f.name) || undefined}
              aria-describedby={bad.includes(f.name) ? errId(f.name) : undefined}
              value={values[f.name]}
              onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            >
              {(f.options ?? []).map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          ) : (
            <input
              className={inputClass}
              type="text"
              inputMode={f.kind === "money" ? "decimal" : undefined}
              placeholder={f.kind === "date" ? "YYYY-MM-DD" : undefined}
              aria-invalid={bad.includes(f.name) || undefined}
              aria-describedby={bad.includes(f.name) ? errId(f.name) : undefined}
              value={values[f.name]}
              onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            />
          )}
          {bad.includes(f.name) ? (
            <FieldError id={errId(f.name)}>{t("invalidField")}</FieldError>
          ) : null}
        </label>
      ))}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? t("working") : submit}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t("cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function Pending({ pending, children }: { pending: boolean; children: ReactNode }) {
  const show = useDelayed(pending);
  if (!pending) return <>{children}</>;
  return show ? <Skeleton className="h-32 w-full" /> : null;
}

function Failed({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("adminFinance");
  return (
    <EmptyState
      role="alert"
      title={t("errorTitle")}
      action={<Button onClick={onRetry}>{t("retry")}</Button>}
    />
  );
}

const METHODS = ["neft", "imps", "rtgs"];
const REMIT_METHODS = ["upi", "neft", "imps", "rtgs", "cash"];

// ---------------------------------------------------------------------------------------------------------
function SettlementActions({ item }: { item: QueueItem }) {
  const t = useTranslations("adminFinance");
  const [mode, setMode] = useState<null | "reject" | "payout" | "fail">(null);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const decide = useFinanceAction(api.decideSettlement);
  const start = useFinanceAction(api.startSettlement);
  const fail = useFinanceAction((a: { id: string; reason: string }) =>
    api.failSettlement(a.id, a.reason),
  );
  const payout = useFinanceAction(api.recordPayout);
  const flashOn = useFlashEnabled();
  const flash = useFinanceAction(api.flashSettle);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      setMode(null);
    } catch (e) {
      setError(mapFinanceError(e));
    }
  };
  const s = item.status;
  return (
    <div className="space-y-2">
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        {s === "pending" ? (
          <>
            <Button
              disabled={decide.isPending}
              onClick={() =>
                void run(() =>
                  decide.mutateAsync({
                    id: item.id,
                    decision: "approve",
                    reason: null,
                    version: item.version,
                  }),
                )
              }
            >
              {t("settlements.approve")}
            </Button>
            <Button variant="outline" onClick={() => setMode("reject")}>
              {t("settlements.reject")}
            </Button>
          </>
        ) : null}
        {s === "approved" ? (
          <Button
            variant="outline"
            disabled={start.isPending}
            onClick={() => void run(() => start.mutateAsync(item.id))}
          >
            {t("settlements.start")}
          </Button>
        ) : null}
        {flashOn.data === true && (s === "pending" || s === "approved" || s === "processing") ? (
          <Button
            variant="outline"
            disabled={flash.isPending}
            title={t("settlements.flashHint")}
            onClick={() => void run(() => flash.mutateAsync(item.id))}
          >
            {flash.isPending ? t("settlements.flashing") : t("settlements.flash")}
          </Button>
        ) : null}
        {s === "approved" || s === "processing" ? (
          <>
            <Button onClick={() => setMode("payout")}>{t("settlements.recordPayout")}</Button>
            <Button variant="outline" onClick={() => setMode("fail")}>
              {t("settlements.markFailed")}
            </Button>
          </>
        ) : null}
      </div>
      {mode === "reject" ? (
        <MiniForm
          fields={[{ name: "reason", label: t("settlements.reasonLabel") }]}
          submit={t("settlements.reject")}
          onCancel={() => setMode(null)}
          onSubmit={(v) =>
            run(() =>
              decide.mutateAsync({
                id: item.id,
                decision: "reject",
                reason: v.reason!.trim(),
                version: item.version,
              }),
            )
          }
        />
      ) : null}
      {mode === "fail" ? (
        <MiniForm
          fields={[{ name: "reason", label: t("settlements.reasonLabel") }]}
          submit={t("settlements.markFailed")}
          onCancel={() => setMode(null)}
          onSubmit={(v) => run(() => fail.mutateAsync({ id: item.id, reason: v.reason!.trim() }))}
        />
      ) : null}
      {mode === "payout" ? (
        <MiniForm
          fields={[
            { name: "method", label: t("settlements.method"), kind: "select", options: METHODS },
            { name: "utr", label: t("settlements.utr") },
            { name: "date", label: t("settlements.date"), kind: "date" },
            {
              name: "proof",
              label: t("settlements.proof"),
              kind: "file",
              optional: true,
              accept: "application/pdf,image/png,image/jpeg,image/webp",
            },
          ]}
          submit={t("settlements.recordPayout")}
          onCancel={() => setMode(null)}
          onSubmit={(v, f) =>
            run(async () => {
              // the proof goes up first; if the payout is then refused the unrecorded file is removed again
              const proofPath = f.proof ? await api.uploadProof(item.id, f.proof) : null;
              try {
                await payout.mutateAsync({
                  id: item.id,
                  method: v.method!,
                  utr: v.utr!.trim(),
                  date: v.date!.trim(),
                  proofPath,
                });
              } catch (e) {
                if (proofPath) await api.removeProof(proofPath);
                throw e;
              }
            })
          }
        />
      ) : null}
    </div>
  );
}

const STATUSES = [
  "pending",
  "approved",
  "processing",
  "completed",
  "failed",
  "rejected",
  "cancelled",
];

function ProofLink({ path }: { path: string }) {
  const t = useTranslations("adminFinance");
  const [error, setError] = useState(false);
  return (
    <div>
      <Button
        variant="outline"
        onClick={() => {
          setError(false);
          api.proofUrl(path).then(
            (u) => window.open(u, "_blank", "noopener"),
            () => setError(true),
          );
        }}
      >
        {t("settlements.viewProof")}
      </Button>
      {error ? <p className="text-sm text-destructive">{t("settlements.proofFailed")}</p> : null}
    </div>
  );
}

function Settlements() {
  const t = useTranslations("adminFinance");
  const [status, setStatus] = useState<string>("pending");
  const q = useQueue(status);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm">
        <span className="font-medium">{t("settlements.filter")}</span>
        <select
          className="h-11 rounded-md border border-border bg-background px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}` as never)}
            </option>
          ))}
        </select>
      </label>
      {q.isError ? (
        <Failed onRetry={() => void q.refetch()} />
      ) : (
        <Pending pending={q.isPending}>
          {items.length === 0 ? (
            <EmptyState title={t("settlements.empty")} />
          ) : (
            <ul className="space-y-3">
              {items.map((i) => (
                <li key={i.id}>
                  <Card className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold">{i.seller_name ?? i.seller_id}</p>
                        <p className="text-sm text-muted-foreground">
                          {t("settlements.requestedAt", {
                            when: formatDateTime(i.requested_at, "en"),
                          })}
                        </p>
                        {i.bank ? (
                          <p className="text-sm">
                            {t("settlements.bank", {
                              holder: i.bank.holder,
                              ifsc: i.bank.ifsc,
                              last4: i.bank.last4,
                            })}
                          </p>
                        ) : null}
                        <p className="text-sm text-muted-foreground">
                          {t("settlements.payable", { amount: money(i.payable_paise) })}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-lg font-semibold tabular-nums">
                          {money(i.amount_paise)}
                        </p>
                        <p className="text-sm">{t(`status.${i.status}` as never)}</p>
                      </div>
                    </div>
                    {i.payout ? (
                      <p className="text-sm">
                        {t("settlements.paid", {
                          method: i.payout.method.toUpperCase(),
                          utr: i.payout.utr,
                          date: i.payout.transfer_date,
                        })}
                      </p>
                    ) : null}
                    {i.payout?.proof_path ? <ProofLink path={i.payout.proof_path} /> : null}
                    {i.bank_change_pending ? (
                      <Alert variant="error">{t("settlements.bankChangePending")}</Alert>
                    ) : null}
                    {i.decision_reason ? (
                      <p className="text-sm text-muted-foreground">{i.decision_reason}</p>
                    ) : null}
                    <SettlementActions item={i} />
                  </Card>
                </li>
              ))}
            </ul>
          )}
          {q.hasNextPage ? (
            <Button
              variant="outline"
              disabled={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              {t("loadMore")}
            </Button>
          ) : null}
        </Pending>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
function Cod() {
  const t = useTranslations("adminFinance");
  const q = useCodAccounts();
  const remit = useFinanceAction(api.recordRemittance);
  const reconcile = useFinanceAction(api.reconcileRemittance);
  const net = useFinanceAction((a: { sellerId: string; key: string }) =>
    api.netReceivable(a.sellerId, a.key),
  );
  const [open, setOpen] = useState<string | null>(null);
  const [netError, setNetError] = useState<FinanceErrorKey | null>(null);
  const [formId] = useState(() => crypto.randomUUID());
  if (q.isError) return <Failed onRetry={() => void q.refetch()} />;
  return (
    <Pending pending={q.isPending}>
      {q.data ? (
        <div className="space-y-4">
          {netError ? <Alert variant="error">{t(`errors.${netError}` as never)}</Alert> : null}
          <section className="space-y-2">
            <h2 className="text-base font-semibold">{t("cod.owing")}</h2>
            {q.data.sellers.length === 0 ? (
              <EmptyState title={t("cod.none")} />
            ) : (
              q.data.sellers.map((s) => (
                <Card key={s.seller_id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">{s.seller_name ?? s.seller_id}</p>
                      <p className="text-sm text-muted-foreground">
                        {t("cod.row", {
                          count: s.open_receivables,
                          since: formatDateTime(s.oldest_since, "en"),
                          payable: money(s.payable_paise),
                        })}
                      </p>
                    </div>
                    <p className="text-lg font-semibold tabular-nums">
                      {money(s.outstanding_paise)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => setOpen(open === s.seller_id ? null : s.seller_id)}>
                      {t("cod.record")}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={net.isPending}
                      onClick={() => {
                        setNetError(null);
                        net
                          .mutateAsync({
                            sellerId: s.seller_id,
                            key: `${formId}-net-${s.seller_id}-${s.outstanding_paise}`,
                          })
                          .catch((e: unknown) => setNetError(mapFinanceError(e)));
                      }}
                    >
                      {t("cod.net")}
                    </Button>
                  </div>
                  {open === s.seller_id ? (
                    <MiniForm
                      fields={[
                        { name: "amount", label: t("cod.amount"), kind: "money" },
                        {
                          name: "method",
                          label: t("cod.method"),
                          kind: "select",
                          options: REMIT_METHODS,
                        },
                        { name: "reference", label: t("cod.reference") },
                        { name: "date", label: t("cod.date"), kind: "date" },
                        { name: "note", label: t("cod.note"), optional: true },
                      ]}
                      submit={t("cod.record")}
                      onCancel={() => setOpen(null)}
                      onSubmit={async (v) => {
                        const paise = rupeesToPaise(v.amount!)!;
                        await remit.mutateAsync({
                          sellerId: s.seller_id,
                          amountPaise: paise,
                          method: v.method!,
                          reference: v.reference!.trim(),
                          receivedOn: v.date!.trim(),
                          note: v.note!.trim() || null,
                          key: `${formId}-${hashOf([s.seller_id, paise, v.method, v.reference])}`,
                        });
                        setOpen(null);
                      }}
                    />
                  ) : null}
                </Card>
              ))
            )}
          </section>
          <section className="space-y-2">
            <h2 className="text-base font-semibold">{t("cod.toReconcile")}</h2>
            {q.data.unreconciled.length === 0 ? (
              <EmptyState title={t("cod.nothingToReconcile")} />
            ) : (
              q.data.unreconciled.map((m) => (
                <Card key={m.id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">{m.seller_name ?? m.seller_id}</p>
                      <p className="text-sm text-muted-foreground">
                        {m.method.toUpperCase()} · {m.reference} · {m.received_on}
                      </p>
                      {m.reconcile_note ? <p className="text-sm">{m.reconcile_note}</p> : null}
                    </div>
                    <div className="text-right">
                      <p className="font-semibold tabular-nums">{money(m.amount_paise)}</p>
                      <p className="text-sm">{t(`cod.state.${m.status}` as never)}</p>
                    </div>
                  </div>
                  {m.status === "recorded" ? (
                    m.recorded_by_me ? (
                      <p className="text-sm text-muted-foreground">{t("cod.ownRecord")}</p>
                    ) : (
                      <MiniForm
                        fields={[
                          {
                            name: "confirmed",
                            label: t("cod.confirmed"),
                            kind: "money",
                            initial: String(m.amount_paise / 100),
                          },
                          { name: "note", label: t("cod.differenceNote"), optional: true },
                        ]}
                        submit={t("cod.reconcile")}
                        onSubmit={async (v) => {
                          await reconcile.mutateAsync({
                            id: m.id,
                            confirmedPaise: rupeesToPaise(v.confirmed!)!,
                            note: v.note!.trim() || null,
                          });
                        }}
                      />
                    )
                  ) : null}
                </Card>
              ))
            )}
          </section>
        </div>
      ) : null}
    </Pending>
  );
}

// ---------------------------------------------------------------------------------------------------------
function Deposits() {
  const t = useTranslations("adminFinance");
  const q = useDepositQueue();
  const decide = useFinanceAction(api.decideDeposit);
  const setReq = useFinanceAction(api.setRequirement);
  const receive = useFinanceAction(api.recordDeposit);
  const forfeit = useFinanceAction(api.proposeForfeit);
  const [formId] = useState(() => crypto.randomUUID());
  const [refundOpen, setRefundOpen] = useState<string | null>(null);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  if (q.isError) return <Failed onRetry={() => void q.refetch()} />;
  return (
    <Pending pending={q.isPending}>
      {q.data ? (
        <div className="space-y-4">
          {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
          <section className="space-y-2">
            <h2 className="text-base font-semibold">{t("deposits.pending")}</h2>
            {q.data.pending.length === 0 ? (
              <EmptyState title={t("deposits.nonePending")} />
            ) : (
              q.data.pending.map((r) => (
                <Card key={r.id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">{r.seller_name ?? r.seller_id}</p>
                      <p className="text-sm">
                        {t(`deposits.kind.${r.kind}` as never)}: {r.reason}
                      </p>
                    </div>
                    <p className="font-semibold tabular-nums">{money(r.amount_paise)}</p>
                  </div>
                  {r.proposed_by_me ? (
                    <p className="text-sm text-muted-foreground">{t("deposits.ownProposal")}</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        onClick={() => {
                          setError(null);
                          if (r.kind === "refund") setRefundOpen(refundOpen === r.id ? null : r.id);
                          else
                            decide
                              .mutateAsync({
                                id: r.id,
                                decision: "approve",
                                note: null,
                                utr: null,
                                date: null,
                              })
                              .catch((e: unknown) => setError(mapFinanceError(e)));
                        }}
                      >
                        {t("deposits.approve")}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setError(null);
                          decide
                            .mutateAsync({
                              id: r.id,
                              decision: "reject",
                              note: t("deposits.rejectedNote"),
                              utr: null,
                              date: null,
                            })
                            .catch((e: unknown) => setError(mapFinanceError(e)));
                        }}
                      >
                        {t("deposits.reject")}
                      </Button>
                    </div>
                  )}
                  {refundOpen === r.id ? (
                    <MiniForm
                      fields={[
                        { name: "utr", label: t("deposits.utr") },
                        { name: "date", label: t("deposits.date"), kind: "date" },
                      ]}
                      submit={t("deposits.approveRefund")}
                      onCancel={() => setRefundOpen(null)}
                      onSubmit={async (v) => {
                        await decide.mutateAsync({
                          id: r.id,
                          decision: "approve",
                          note: null,
                          utr: v.utr!.trim(),
                          date: v.date!.trim(),
                        });
                        setRefundOpen(null);
                      }}
                    />
                  ) : null}
                </Card>
              ))
            )}
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold">{t("deposits.sellers")}</h2>
            {q.data.sellers.length === 0 ? (
              <EmptyState title={t("deposits.noSellers")} />
            ) : (
              <ul className="space-y-1 text-sm">
                {q.data.sellers.map((s) => (
                  <li key={s.seller_id} className="flex justify-between gap-2">
                    <span>
                      {s.seller_name ?? s.seller_id}{" "}
                      <span className="text-muted-foreground">({s.seller_id})</span>
                    </span>
                    <span className="tabular-nums">
                      {t("deposits.row", {
                        balance: money(s.balance_paise),
                        required:
                          s.required_paise === null
                            ? t("deposits.notSet")
                            : money(s.required_paise),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold">{t("deposits.tools")}</h2>
            <p className="text-sm text-muted-foreground">{t("deposits.toolsHint")}</p>
            <MiniForm
              fields={[
                { name: "seller", label: t("deposits.sellerId"), kind: "uuid" },
                { name: "amount", label: t("deposits.requiredAmount"), kind: "money" },
                { name: "reason", label: t("deposits.reasonLabel") },
              ]}
              submit={t("deposits.setRequired")}
              onSubmit={async (v) => {
                await setReq.mutateAsync({
                  sellerId: v.seller!.trim(),
                  requiredPaise: rupeesToPaise(v.amount!)!,
                  reason: v.reason!.trim(),
                });
              }}
            />
            <MiniForm
              fields={[
                { name: "seller", label: t("deposits.sellerId"), kind: "uuid" },
                { name: "amount", label: t("deposits.receivedAmount"), kind: "money" },
                {
                  name: "method",
                  label: t("deposits.method"),
                  kind: "select",
                  options: REMIT_METHODS,
                },
                { name: "reference", label: t("deposits.reference") },
                { name: "date", label: t("deposits.date"), kind: "date" },
              ]}
              submit={t("deposits.recordReceived")}
              onSubmit={async (v) => {
                const paise = rupeesToPaise(v.amount!)!;
                await receive.mutateAsync({
                  sellerId: v.seller!.trim(),
                  amountPaise: paise,
                  method: v.method!,
                  reference: v.reference!.trim(),
                  receivedOn: v.date!.trim(),
                  note: null,
                  key: `${formId}-dep-${hashOf([v.seller, paise, v.reference])}`,
                });
              }}
            />
            <MiniForm
              fields={[
                { name: "seller", label: t("deposits.sellerId"), kind: "uuid" },
                { name: "amount", label: t("deposits.deductAmount"), kind: "money" },
                { name: "reason", label: t("deposits.reasonLabel") },
              ]}
              submit={t("deposits.proposeDeduction")}
              onSubmit={async (v) => {
                await forfeit.mutateAsync({
                  sellerId: v.seller!.trim(),
                  amountPaise: rupeesToPaise(v.amount!)!,
                  reason: v.reason!.trim(),
                });
              }}
            />
          </section>
        </div>
      ) : null}
    </Pending>
  );
}

// ---------------------------------------------------------------------------------------------------------
function Banks() {
  const t = useTranslations("adminFinance");
  const [sellerId, setSellerId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const q = useSellerFinance(sellerId);
  const verify = useFinanceAction(api.verifyBank);
  const [rejecting, setRejecting] = useState(false);
  const act = async (decision: "verify" | "reject", reason: string | null) => {
    const b = q.data?.bank_pending;
    if (!b) return;
    setError(null);
    try {
      await verify.mutateAsync({ bankId: b.id, decision, reason });
      setRejecting(false);
    } catch (e) {
      setError(mapFinanceError(e));
    }
  };
  return (
    <div className="space-y-3">
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const ok = isUuid(text);
          setInvalid(!ok);
          setSellerId(ok ? text.trim() : null);
        }}
      >
        <label className="flex-1 space-y-1 text-sm">
          <span className="font-medium">{t("banks.sellerId")}</span>
          <input
            className={inputClass}
            value={text}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? "bank-seller-error" : undefined}
            onChange={(e) => setText(e.target.value)}
          />
          {invalid ? <FieldError id="bank-seller-error">{t("invalidField")}</FieldError> : null}
        </label>
        <Button type="submit">{t("banks.load")}</Button>
      </form>
      {q.isError ? (
        <Alert variant="error">{t(`errors.${mapFinanceError(q.error)}` as never)}</Alert>
      ) : null}
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      {q.data ? (
        <Card className="space-y-2 p-4">
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-muted-foreground">{t("banks.payable")}</dt>
            <dd className="tabular-nums">{money(q.data.payable_paise)}</dd>
            <dt className="text-muted-foreground">{t("banks.receivable")}</dt>
            <dd className="tabular-nums">{money(q.data.receivable_paise)}</dd>
            <dt className="text-muted-foreground">{t("banks.available")}</dt>
            <dd className="tabular-nums">{money(q.data.available_paise)}</dd>
            <dt className="text-muted-foreground">{t("banks.verified")}</dt>
            <dd>
              {q.data.bank
                ? `${q.data.bank.holder} · ${q.data.bank.ifsc} · ****${q.data.bank.last4}`
                : t("banks.none")}
            </dd>
          </dl>
          {q.data.bank_pending ? (
            <div className="space-y-2">
              <p className="text-sm">
                {t("banks.pending", {
                  holder: q.data.bank_pending.holder,
                  ifsc: q.data.bank_pending.ifsc,
                  last4: q.data.bank_pending.last4,
                })}
              </p>
              <p className="text-sm text-muted-foreground">{t("banks.checkNote")}</p>
              <div className="flex gap-2">
                <Button disabled={verify.isPending} onClick={() => void act("verify", null)}>
                  {t("banks.verify")}
                </Button>
                <Button variant="outline" onClick={() => setRejecting(true)}>
                  {t("banks.reject")}
                </Button>
              </div>
              {rejecting ? (
                <MiniForm
                  fields={[{ name: "reason", label: t("settlements.reasonLabel") }]}
                  submit={t("banks.reject")}
                  onCancel={() => setRejecting(false)}
                  onSubmit={(v) => act("reject", v.reason!.trim())}
                />
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
const AUDIT_ACTIONS = [
  "finance.settlement.request",
  "finance.settlement.cancel",
  "finance.settlement.approve",
  "finance.settlement.reject",
  "finance.settlement.processing",
  "finance.settlement.fail",
  "finance.payout.record",
  "finance.cod_remittance.record",
  "finance.cod_remittance.reconcile",
  "finance.netting",
  "finance.deposit.received",
  "finance.deposit.requirement",
  "finance.deposit.forfeit.propose",
  "finance.deposit.forfeit.approve",
  "finance.deposit.forfeit.reject",
  "finance.deposit.refund.request",
  "finance.deposit.refund.approve",
  "finance.deposit.refund.reject",
  "finance.bank_account.change_requested",
  "finance.bank_account.verify",
  "finance.bank_account.reject",
];

/** Read-only history of every money action (the audit rows 0073 to 0080 write). Filter by seller, date and action. The newest 30 days load first. */
function AuditPanel() {
  const t = useTranslations("adminFinance");
  const [draft, setDraft] = useState({ seller: "", from: "", to: "", action: "" });
  const [filters, setFilters] = useState<{
    sellerId: string | null;
    from: string | null;
    to: string | null;
    action: string | null;
  }>({ sellerId: null, from: null, to: null, action: null });
  const [bad, setBad] = useState<string[]>([]);
  const q = useAudit(filters);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const date = (v: string) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v);
  const apply = (e: FormEvent) => {
    e.preventDefault();
    const b = [
      draft.seller !== "" && !isUuid(draft.seller) ? "seller" : "",
      !date(draft.from) ? "from" : "",
      !date(draft.to) ? "to" : "",
    ].filter(Boolean);
    setBad(b);
    if (b.length > 0) return;
    setFilters({
      sellerId: draft.seller.trim() || null,
      from: draft.from || null,
      to: draft.to || null,
      action: draft.action || null,
    });
  };
  const money = (p: unknown) => (typeof p === "number" ? formatPaise(p, "en") : null);
  return (
    <div className="space-y-3">
      <form
        onSubmit={apply}
        noValidate
        className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-2"
      >
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("audit.seller")}</span>
          <input
            className={inputClass}
            value={draft.seller}
            aria-invalid={bad.includes("seller") || undefined}
            aria-describedby={bad.includes("seller") ? "audit-seller-error" : undefined}
            onChange={(e) => setDraft((d) => ({ ...d, seller: e.target.value }))}
          />
          {bad.includes("seller") ? (
            <FieldError id="audit-seller-error">{t("invalidField")}</FieldError>
          ) : null}
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("audit.action")}</span>
          <select
            className={inputClass}
            value={draft.action}
            onChange={(e) => setDraft((d) => ({ ...d, action: e.target.value }))}
          >
            <option value="">{t("audit.anyAction")}</option>
            {AUDIT_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {t.has(`audit.actions.${a.replace(/\./g, "_")}` as never)
                  ? t(`audit.actions.${a.replace(/\./g, "_")}` as never)
                  : a}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("audit.from")}</span>
          <input
            className={inputClass}
            placeholder="YYYY-MM-DD"
            value={draft.from}
            aria-invalid={bad.includes("from") || undefined}
            aria-describedby={bad.includes("from") ? "audit-from-error" : undefined}
            onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
          />
          {bad.includes("from") ? (
            <FieldError id="audit-from-error">{t("invalidField")}</FieldError>
          ) : null}
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("audit.to")}</span>
          <input
            className={inputClass}
            placeholder="YYYY-MM-DD"
            value={draft.to}
            aria-invalid={bad.includes("to") || undefined}
            aria-describedby={bad.includes("to") ? "audit-to-error" : undefined}
            onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
          />
          {bad.includes("to") ? (
            <FieldError id="audit-to-error">{t("invalidField")}</FieldError>
          ) : null}
        </label>
        <div className="sm:col-span-2">
          <Button type="submit">{t("audit.apply")}</Button>
        </div>
      </form>
      <p className="text-sm text-muted-foreground">{t("audit.note")}</p>
      {q.isError ? (
        <Failed onRetry={() => void q.refetch()} />
      ) : (
        <Pending pending={q.isPending}>
          {items.length === 0 ? (
            <EmptyState title={t("audit.empty")} />
          ) : (
            <ul className="space-y-2">
              {items.map((r) => (
                <li key={r.id}>
                  <Card className="space-y-0.5 p-3">
                    <p className="font-medium">
                      {t.has(`audit.actions.${r.action.replace(/\./g, "_")}` as never)
                        ? t(`audit.actions.${r.action.replace(/\./g, "_")}` as never)
                        : r.action}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {r.seller_name ?? r.seller_id ?? t("audit.noSeller")}
                      {money(r.detail.amount_paise) ? ` · ${money(r.detail.amount_paise)}` : ""}
                      {typeof r.detail.utr === "string" ? ` · UTR ${r.detail.utr}` : ""}
                      {typeof r.detail.reference === "string" ? ` · ${r.detail.reference}` : ""}
                      {typeof r.detail.status === "string" ? ` · ${r.detail.status}` : ""}
                    </p>
                    {r.reason ? <p className="text-sm">{r.reason}</p> : null}
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(r.at, "en")} · {r.actor_role ?? "?"}
                      {r.actor ? ` · …${r.actor}` : ""}
                    </p>
                  </Card>
                </li>
              ))}
            </ul>
          )}
          {q.hasNextPage ? (
            <Button
              variant="outline"
              disabled={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              {t("loadMore")}
            </Button>
          ) : null}
        </Pending>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
/** Refunds the payment partner could not finish: waiting for balance, or to be done by hand. One person records the partner's reference, a different person confirms. */
function RefundRow({ r }: { r: ManualRefund }) {
  const t = useTranslations("adminFinance");
  const record = useFinanceAction(api.recordManualRefund);
  const confirm = useFinanceAction(api.confirmManualRefund);
  const release = useFinanceAction(api.releaseRefundFloat);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(mapFinanceError(e));
    }
  };
  const reasonKey = [
    "cancel",
    "return",
    "rto",
    "late_capture",
    "duplicate",
    "goodwill",
    "claim",
  ].includes(r.reason)
    ? r.reason
    : "other";
  return (
    <Card className="space-y-2 p-4">
      <p className="font-medium">
        {r.state === "manual" ? t("refunds.stateManual") : t("refunds.stateFloat")}
      </p>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <dt className="text-muted-foreground">{t("refunds.amount")}</dt>
        <dd className="tabular-nums">{money(r.amount_paise)}</dd>
        <dt className="text-muted-foreground">{t("refunds.reason")}</dt>
        <dd>{t(`refunds.reasons.${reasonKey}` as never)}</dd>
        <dt className="text-muted-foreground">{t("refunds.order")}</dt>
        <dd>{r.order_no ?? "-"}</dd>
        <dt className="text-muted-foreground">{t("refunds.payment")}</dt>
        <dd className="break-all">{r.provider_payment_id ?? "-"}</dd>
        <dt className="text-muted-foreground">{t("refunds.since")}</dt>
        <dd>{formatDateTime(r.since, "en")}</dd>
        {r.code ? (
          <>
            <dt className="text-muted-foreground">{t("refunds.code")}</dt>
            <dd>{r.code}</dd>
          </>
        ) : null}
        {r.reference ? (
          <>
            <dt className="text-muted-foreground">{t("refunds.reference")}</dt>
            <dd className="break-all">{r.reference}</dd>
          </>
        ) : null}
      </dl>
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      {r.state === "awaiting_float" ? (
        <MiniForm
          fields={[{ name: "reason", label: t("refunds.releaseReason") }]}
          submit={t("refunds.release")}
          onSubmit={async (v) => {
            await release.mutateAsync({ id: r.id, reason: v.reason!.trim() });
          }}
        />
      ) : r.reference === null ? (
        <MiniForm
          fields={[
            { name: "reference", label: t("refunds.referenceLabel") },
            { name: "note", label: t("refunds.noteLabel"), optional: true },
          ]}
          submit={t("refunds.record")}
          onSubmit={async (v) => {
            await record.mutateAsync({
              id: r.id,
              reference: v.reference!.trim(),
              note: v.note!.trim() === "" ? null : v.note!.trim(),
            });
          }}
        />
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {r.recorded_by_me ? t("refunds.recordedBy") : t("refunds.recordedByOther")}
            {" · "}
            {t("refunds.confirmNote")}
          </p>
          <Button
            disabled={confirm.isPending}
            onClick={() => void run(() => confirm.mutateAsync(r.id))}
          >
            {t("refunds.confirm")}
          </Button>
        </div>
      )}
    </Card>
  );
}

function Refunds() {
  const t = useTranslations("adminFinance");
  const q = useManualRefunds();
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("refunds.intro")}</p>
      {q.isError ? (
        <Failed onRetry={() => void q.refetch()} />
      ) : (
        <Pending pending={q.isPending}>
          {q.data && q.data.items.length === 0 ? (
            <EmptyState title={t("refunds.empty")} />
          ) : (
            (q.data?.items ?? []).map((r) => <RefundRow key={r.id} r={r} />)
          )}
        </Pending>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------

function DisputeLine({
  d,
  hours,
}: {
  d: PaymentsAlerts["disputes"][number] | PaymentsOverview["disputes"][number];
  hours?: number;
}) {
  const t = useTranslations("adminFinance");
  const near = "near" in d ? d.near : false;
  const overdue = "overdue" in d ? d.overdue : false;
  return (
    <Card className="space-y-1 p-3 text-sm">
      <p className="font-medium">
        {t(`disputes.status.${d.status}` as never)} ·{" "}
        <span className="tabular-nums">{money(d.amount_paise)}</span>
      </p>
      <dl className="grid grid-cols-2 gap-1">
        <dt className="text-muted-foreground">{t("refunds.order")}</dt>
        <dd>{d.order_no ?? "-"}</dd>
        <dt className="text-muted-foreground">{t("disputes.id")}</dt>
        <dd className="break-all">{d.pa_dispute_id}</dd>
        {d.phase ? (
          <>
            <dt className="text-muted-foreground">{t("disputes.phase")}</dt>
            <dd>{d.phase}</dd>
          </>
        ) : null}
        {d.respond_by ? (
          <>
            <dt className="text-muted-foreground">{t("disputes.respondBy")}</dt>
            <dd>{formatDateTime(d.respond_by, "en")}</dd>
          </>
        ) : null}
      </dl>
      {overdue ? (
        <p className="font-medium text-destructive">{t("disputes.overdue")}</p>
      ) : near ? (
        <p className="font-medium text-destructive">{t("disputes.near", { hours: hours ?? 0 })}</p>
      ) : null}
      {!d.matched ? <p className="text-destructive">{t("disputes.unmatched")}</p> : null}
      {d.needs_review ? <p className="text-destructive">{t("disputes.needsReview")}</p> : null}
    </Card>
  );
}

/** Everything unresolved in payments that no other screen shows a person. Read only: the Refunds tab is where a manual refund is acted on. */
function Alerts() {
  const t = useTranslations("adminFinance");
  const q = usePaymentsAlerts();
  const dl = useDeadLetters().data;
  const a = q.data;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("alerts.intro")}</p>
      {dl && dl.count > 0 ? (
        <Alert variant="error">
          {t("alerts.deadLetters", {
            count: dl.count,
            since: dl.oldest_at ? formatDateTime(dl.oldest_at, "en") : "-",
          })}
        </Alert>
      ) : null}
      {q.isError ? (
        <Failed onRetry={() => void q.refetch()} />
      ) : (
        <Pending pending={q.isPending}>
          {a && a.counts.total === 0 ? <EmptyState title={t("alerts.empty")} /> : null}
          {a && a.refunds.length > 0 ? (
            <section aria-labelledby="alerts-refunds" className="space-y-2">
              <h2 id="alerts-refunds" className="font-semibold">
                {t("alerts.refundsTitle", { count: a.counts.refunds })}
              </h2>
              <p className="text-sm text-muted-foreground">{t("alerts.refundsHint")}</p>
              {a.refunds.map((r) => (
                <Card key={r.id} className="p-3 text-sm">
                  <p className="font-medium">
                    {r.state === "manual" ? t("refunds.stateManual") : t("refunds.stateFloat")} ·{" "}
                    <span className="tabular-nums">{money(r.amount_paise)}</span>
                  </p>
                  <p className="text-muted-foreground">
                    {r.order_no ?? "-"} · {t("refunds.since")} {formatDateTime(r.since, "en")}
                  </p>
                </Card>
              ))}
            </section>
          ) : null}
          {a && a.disputes.length > 0 ? (
            <section aria-labelledby="alerts-disputes" className="space-y-2">
              <h2 id="alerts-disputes" className="font-semibold">
                {t("alerts.disputesTitle", { count: a.counts.disputes })}
              </h2>
              {a.disputes.map((d) => (
                <DisputeLine key={d.id} d={d} hours={a.alert_hours} />
              ))}
            </section>
          ) : null}
          {a && a.invariant_breaks.length > 0 ? (
            <section aria-labelledby="alerts-breaks" className="space-y-2">
              <h2 id="alerts-breaks" className="font-semibold">
                {t("alerts.breaksTitle", { count: a.counts.invariant_breaks })}
              </h2>
              {a.invariant_breaks.map((b) => (
                <Card key={b.id} className="space-y-1 p-3 text-sm">
                  <p className="font-medium">
                    {b.seller_name ?? b.seller_id} ·{" "}
                    {t(
                      (b.kind === "held_exceeds_payable"
                        ? "alerts.breakHeld"
                        : "alerts.breakReserved") as never,
                    )}
                  </p>
                  <p className="tabular-nums text-muted-foreground">
                    {t("alerts.payable")} {money(b.payable_paise)} · {t("alerts.held")}{" "}
                    {money(b.held_paise)} · {t("alerts.reserved")} {money(b.reserved_paise)}
                  </p>
                  <p className="text-muted-foreground">{formatDateTime(b.detected_at, "en")}</p>
                </Card>
              ))}
            </section>
          ) : null}
          {a && a.kyc_decrypt.count > 0 ? (
            <section aria-labelledby="alerts-kyc" className="space-y-2">
              <h2 id="alerts-kyc" className="font-semibold">
                {t("alerts.kycTitle")}
              </h2>
              <Card className="p-3 text-sm">
                {t("alerts.kycBody", {
                  count: a.kyc_decrypt.count,
                  at: a.kyc_decrypt.last_at ? formatDateTime(a.kyc_decrypt.last_at, "en") : "-",
                })}
              </Card>
            </section>
          ) : null}
        </Pending>
      )}
    </div>
  );
}

const TRANSFER_STATES = [
  "planned",
  "created_on_hold",
  "release_requested",
  "released",
  "settled",
  "reversal_requested",
  "partially_reversed",
  "reversed",
  "failed",
  "cancelled",
  "unknown",
];
const TRANSFER_ATTENTION = [
  "converse_guard",
  "parity_mismatch",
  "release_failed",
  "transfer_failed",
  "amount_mismatch",
  "destination_mismatch",
  "destination_changed",
  "hold_reverted",
  "reversal_outside",
  "reversal_impossible",
  "reversal_drift",
  "restore_needs_finance",
  "unknown_outcome",
];
const TRANSFER_BLOCKERS = [
  "not_delivered",
  "open_return",
  "rejected_return",
  "open_refund",
  "open_grievance",
  "open_dispute",
];

/** One Route transfer: state, age, why it is not released yet, and the few actions that are legal. Every action needs a reason and leaves an audit row. */
function TransferLine({ x }: { x: TransferRow }) {
  const t = useTranslations("adminFinance");
  const retry = useFinanceAction(api.retryTransferRelease);
  const cancel = useFinanceAction(api.cancelTransfer);
  const ack = useFinanceAction(api.acknowledgeTransfer);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const stateKey = TRANSFER_STATES.includes(x.state) ? x.state : "unknown";
  const attention = x.attention
    ? TRANSFER_ATTENTION.includes(x.attention)
      ? x.attention
      : "unknown_outcome"
    : null;
  const act =
    (fn: (a: { id: string; reason: string }) => Promise<unknown>) =>
    async (v: Record<string, string>) => {
      setError(null);
      try {
        await fn({ id: x.id, reason: v.reason!.trim() });
      } catch (e) {
        setError(mapFinanceError(e));
      }
    };
  return (
    <Card className="space-y-2 p-3 text-sm">
      <p className="font-medium tabular-nums">
        {x.seller_name ?? x.seller_id} · {money(x.amount_paise - x.reversed_paise)}
        {x.kind === "restore" ? ` · ${t("held.transferRestore")}` : ""}
      </p>
      <p className="text-muted-foreground">
        {x.order_no ?? "-"} · {t(`held.transferState.${stateKey}` as never)} ·{" "}
        {t("held.age", { days: x.age_days })}
      </p>
      {x.reversed_paise > 0 ? (
        <p className="tabular-nums">
          {t("held.transferReversed", { amount: money(x.reversed_paise) })}
        </p>
      ) : null}
      {x.hold_alert ? (
        <Alert variant="info">{t("held.holdAged", { days: x.age_days })}</Alert>
      ) : null}
      {attention ? (
        <Alert variant="error">{t(`held.transferAttention.${attention}` as never)}</Alert>
      ) : null}
      {x.blockers.length > 0 ? (
        <p className="text-muted-foreground">
          {t("held.blockedBy")}{" "}
          {x.blockers
            .map((b) => t(`held.blockers.${TRANSFER_BLOCKERS.includes(b) ? b : "other"}` as never))
            .join(", ")}
        </p>
      ) : null}
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      {x.can_retry && (x.attention || x.release_attempts > 0) ? (
        <MiniForm
          fields={[{ name: "reason", label: t("held.reasonLabel") }]}
          submit={t("held.retryRelease")}
          onSubmit={act(retry.mutateAsync)}
        />
      ) : null}
      {x.can_cancel ? (
        <MiniForm
          fields={[{ name: "reason", label: t("held.reasonLabel") }]}
          submit={t("held.cancelTransfer")}
          onSubmit={act(cancel.mutateAsync)}
        />
      ) : null}
      {attention && x.state !== "unknown" ? (
        <MiniForm
          fields={[{ name: "reason", label: t("held.reasonLabel") }]}
          submit={t("held.acknowledge")}
          onSubmit={act(ack.mutateAsync)}
        />
      ) : null}
    </Card>
  );
}

/** Held money with ages and every dispute. Transfers and reconciliation breaks have no source yet: they say so instead of showing zeros. */
function HeldAndDisputes() {
  const t = useTranslations("adminFinance");
  const q = usePaymentsOverview();
  const o = q.data;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("held.intro")}</p>
      {q.isError ? (
        <Failed onRetry={() => void q.refetch()} />
      ) : (
        <Pending pending={q.isPending}>
          {o ? (
            <>
              <section aria-labelledby="held-held" className="space-y-2">
                <h2 id="held-held" className="font-semibold">
                  {t("held.heldTitle")}
                </h2>
                <p className="tabular-nums">
                  {t("held.total")}: {money(o.held.total_paise)} ({o.held.count})
                </p>
                {o.held.items.length === 0 ? (
                  <EmptyState title={t("held.heldEmpty")} />
                ) : (
                  o.held.items.map((h) => (
                    <Card key={h.shipment_id} className="p-3 text-sm">
                      <p className="font-medium tabular-nums">
                        {h.seller_name ?? h.seller_id} · {money(h.amount_paise)}
                      </p>
                      <p className="text-muted-foreground">
                        {h.order_no ?? "-"} · {h.state} · {t("held.age", { days: h.age_days })}
                      </p>
                    </Card>
                  ))
                )}
              </section>
              <section aria-labelledby="held-disputes" className="space-y-2">
                <h2 id="held-disputes" className="font-semibold">
                  {t("held.disputesTitle")}
                </h2>
                {o.disputes.length === 0 ? (
                  <EmptyState title={t("held.disputesEmpty")} />
                ) : (
                  o.disputes.map((d) => <DisputeLine key={d.id} d={d} />)
                )}
              </section>
              <section aria-labelledby="held-transfers" className="space-y-2">
                <h2 id="held-transfers" className="font-semibold">
                  {t("held.transfersTitle")}
                </h2>
                {!o.transfers.available ? (
                  <p className="text-sm text-muted-foreground">{t("held.notAvailable")}</p>
                ) : (o.transfers.items ?? []).length === 0 ? (
                  <EmptyState title={t("held.transfersEmpty")} />
                ) : (
                  <>
                    <p className="text-sm tabular-nums">
                      {t("held.transfersCount", {
                        open: o.transfers.open_count ?? 0,
                        attention: o.transfers.attention_count ?? 0,
                      })}
                    </p>
                    {(o.transfers.items ?? []).map((x) => (
                      <TransferLine key={x.id} x={x} />
                    ))}
                  </>
                )}
              </section>
              <section aria-labelledby="held-recon" className="space-y-1">
                <h2 id="held-recon" className="font-semibold">
                  {t("held.reconTitle")}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {o.recon.available ? t("held.reconSoon") : t("held.notAvailable")}
                </p>
              </section>
            </>
          ) : null}
        </Pending>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
type Tab =
  | "alerts"
  | "settlements"
  | "cod"
  | "deposits"
  | "banks"
  | "refunds"
  | "held"
  | "linked"
  | "recon"
  | "disputes"
  | "golive"
  | "audit";
const TABS: Tab[] = [
  "alerts",
  "settlements",
  "cod",
  "deposits",
  "banks",
  "refunds",
  "held",
  "linked",
  "recon",
  "disputes",
  "golive",
  "audit",
];

/** Admin finance desk: settlement requests and manual payouts, COD remittances and reconciliation, security deposits, bank account checks. Every transfer is recorded by hand with its reference. */
export function FinanceView() {
  const t = useTranslations("adminFinance");
  const [tab, setTab] = useState<Tab>("settlements");
  const id = useId();
  const alertCount = usePaymentsAlerts().data?.counts.total ?? 0;
  // ARIA tabs pattern: one tab stop on the selected tab, arrow keys and Home / End move between tabs.
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = TABS.length - 1;
    const next =
      e.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : e.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    const key = TABS[next]!;
    setTab(key);
    document.getElementById(`${id}-tab-${key}`)?.focus();
  };
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("title")} className="flex flex-wrap gap-2">
        {TABS.map((k, i) => (
          <button
            key={k}
            id={`${id}-tab-${k}`}
            type="button"
            role="tab"
            aria-selected={tab === k}
            aria-controls={`${id}-panel`}
            tabIndex={tab === k ? 0 : -1}
            onClick={() => setTab(k)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`min-h-11 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
              tab === k
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background"
            }`}
          >
            {k === "alerts" && alertCount > 0
              ? t("alerts.tabWithCount", { count: alertCount })
              : t(`tabs.${k}` as never)}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`}>
        {tab === "alerts" ? <Alerts /> : null}
        {tab === "settlements" ? <Settlements /> : null}
        {tab === "cod" ? <Cod /> : null}
        {tab === "deposits" ? <Deposits /> : null}
        {tab === "banks" ? <Banks /> : null}
        {tab === "refunds" ? <Refunds /> : null}
        {tab === "held" ? <HeldAndDisputes /> : null}
        {tab === "recon" ? <Reconciliation /> : null}
        {tab === "disputes" ? <DisputeDesk /> : null}
        {tab === "linked" ? <LinkedAccounts /> : null}
        {tab === "golive" ? <GoLive /> : null}
        {tab === "audit" ? <AuditPanel /> : null}
      </div>
    </div>
  );
}
