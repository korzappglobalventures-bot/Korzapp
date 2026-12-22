import { formatPaise } from "@korza/shared";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Skeleton,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { hashOf, rupeesToPaise } from "../products/errors";
import { LinkedAccountNotice } from "./linked-account-notice";
import { mapFinanceError, type FinanceErrorKey } from "./errors";
import {
  useActivity,
  useCancelSettlement,
  useChangeBank,
  useCod,
  useDeposit,
  useRequestDepositRefund,
  useFlashEnabled,
  useFlashPayout,
  useRequestSettlement,
  useRequests,
  useStatement,
  useSummary,
} from "./hooks";

type Tab = "overview" | "statement" | "settlements" | "cod" | "deposit" | "activity";
const TABS: Tab[] = ["overview", "statement", "settlements", "cod", "deposit", "activity"];

function Money({ paise }: { paise: number }) {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return <span className="tabular-nums">{formatPaise(paise, locale)}</span>;
}

function Loading({ pending, children }: { pending: boolean; children: ReactNode }) {
  const show = useDelayed(pending);
  if (!pending) return <>{children}</>;
  return show ? <Skeleton className="h-32 w-full" /> : null;
}

function Failed({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("finance");
  return (
    <EmptyState
      role="alert"
      title={t("errorTitle")}
      action={<Button onClick={onRetry}>{t("retry")}</Button>}
    />
  );
}

function Stat({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold">{children}</dd>
      {hint ? <dd className="text-sm text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
function Overview() {
  const t = useTranslations("finance");
  const q = useSummary();
  const req = useRequestSettlement();
  const cancel = useCancelSettlement();
  const flashOn = useFlashEnabled();
  const flash = useFlashPayout();
  const [flashDone, setFlashDone] = useState(false);
  const [formId] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState("");
  const [amountError, setAmountError] = useState(false);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const [done, setDone] = useState(false);

  if (q.isError) return <Failed onRetry={() => void q.refetch()} />;
  return (
    <Loading pending={q.isPending}>
      {q.data
        ? (() => {
            const s = q.data;
            const submit = async (e: FormEvent) => {
              e.preventDefault();
              setError(null);
              setDone(false);
              const paise = rupeesToPaise(amount);
              const bad = paise === null || paise < 1 || paise > s.available_paise;
              setAmountError(bad);
              if (bad || paise === null) return;
              try {
                await req.mutateAsync({ amountPaise: paise, key: `${formId}-${hashOf(paise)}` });
                setAmount("");
                setDone(true);
              } catch (err) {
                setError(mapFinanceError(err));
              }
            };
            // Test system only: the same request, completed at once with a test transfer reference (no real money).
            const submitFlash = async () => {
              setError(null);
              setDone(false);
              setFlashDone(false);
              const paise = rupeesToPaise(amount);
              const bad = paise === null || paise < 1 || paise > s.available_paise;
              setAmountError(bad);
              if (bad || paise === null) return;
              try {
                await flash.mutateAsync({ amountPaise: paise, key: `${formId}-f${hashOf(paise)}` });
                setAmount("");
                setFlashDone(true);
              } catch (err) {
                setError(mapFinanceError(err));
              }
            };
            return (
              <div className="space-y-4">
                <Card className="space-y-3 p-4">
                  <h2 className="text-base font-semibold">{t("overview.title")}</h2>
                  <dl className="space-y-3">
                    <Stat label={t("overview.available")} hint={t("overview.availableHint")}>
                      <Money paise={s.available_paise} />
                    </Stat>
                    <Stat label={t("overview.payable")}>
                      <Money paise={s.payable_paise} />
                    </Stat>
                    <Stat label={t("overview.receivable")} hint={t("overview.receivableHint")}>
                      <Money paise={s.receivable_paise} />
                    </Stat>
                    {s.reserved_paise > 0 ? (
                      <Stat label={t("overview.reserved")}>
                        <Money paise={s.reserved_paise} />
                      </Stat>
                    ) : null}
                    {s.in_progress_prepaid_net_paise > 0 ? (
                      <Stat label={t("overview.pending")} hint={t("overview.pendingHint")}>
                        <Money paise={s.in_progress_prepaid_net_paise} />
                      </Stat>
                    ) : null}
                  </dl>
                </Card>

                <BankCard summary={s} />

                <Card className="space-y-3 p-4">
                  <h2 className="text-base font-semibold">{t("request.title")}</h2>
                  {s.open_request ? (
                    <>
                      <Alert variant="info">
                        {t("request.open", {
                          amount: formatPaise(s.open_request.amount_paise, "en"),
                          status: t(`status.${s.open_request.status}` as never),
                        })}
                      </Alert>
                      {s.open_request.status === "pending" ? (
                        <Button
                          variant="outline"
                          disabled={cancel.isPending}
                          onClick={() => void cancel.mutateAsync(s.open_request!.id)}
                        >
                          {t("request.cancel")}
                        </Button>
                      ) : null}
                    </>
                  ) : s.payout_mode === "route" ? (
                    <div className="space-y-2">
                      <Alert variant="info">{t("request.routeNote")}</Alert>
                      {(s.held_paise ?? 0) > 0 ? (
                        <p className="text-sm text-muted-foreground">
                          {t("request.routeHeld", { amount: formatPaise(s.held_paise ?? 0, "en") })}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-2">
                      {error ? (
                        <Alert variant="error">{t(`errors.${error}` as never)}</Alert>
                      ) : null}
                      {done ? <Alert variant="success">{t("request.sent")}</Alert> : null}
                      {flashDone ? <Alert variant="success">{t("request.flashDone")}</Alert> : null}
                      <Field
                        label={t("request.amount")}
                        hint={t("request.amountHint", {
                          max: formatPaise(s.available_paise, "en"),
                        })}
                        required
                        {...(amountError ? { error: t("request.amountInvalid") } : {})}
                      >
                        {(control) => (
                          <Input
                            size="lg"
                            inputMode="decimal"
                            {...control}
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                          />
                        )}
                      </Field>
                      <Button
                        type="submit"
                        size="lg"
                        disabled={
                          req.isPending || s.available_paise < 1 || !s.bank || !!s.bank_pending
                        }
                      >
                        {req.isPending ? t("request.sending") : t("request.send")}
                      </Button>
                      {flashOn.data === true ? (
                        <div className="space-y-1">
                          <Button
                            type="button"
                            size="lg"
                            variant="outline"
                            disabled={
                              flash.isPending ||
                              s.available_paise < 1 ||
                              !s.bank ||
                              !!s.bank_pending
                            }
                            onClick={() => void submitFlash()}
                          >
                            {flash.isPending ? t("request.flashing") : t("request.flash")}
                          </Button>
                          <p className="text-sm text-muted-foreground">{t("request.flashHint")}</p>
                        </div>
                      ) : null}
                      <p className="text-sm text-muted-foreground">{t("request.manualNote")}</p>
                    </form>
                  )}
                </Card>
              </div>
            );
          })()
        : null}
    </Loading>
  );
}

// ---------------------------------------------------------------------------------------------------------
/** The payout account. A new account is only a REQUEST: the verified one stays in use until finance has checked the new one. */
function BankCard({ summary: s }: { summary: import("./schema").Summary }) {
  const t = useTranslations("finance");
  const change = useChangeBank();
  const [open, setOpen] = useState(false);
  const [formId] = useState(() => crypto.randomUUID());
  const [f, setF] = useState({ holder: "", ifsc: "", account: "", again: "" });
  const [bad, setBad] = useState<string[]>([]);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const [sent, setSent] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((v) => ({ ...v, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSent(false);
    const account = f.account.replace(/[\s-]/g, "");
    const errs = [
      f.holder.trim().length < 2 || f.holder.trim().length > 120 ? "holder" : "",
      !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(f.ifsc.trim()) ? "ifsc" : "",
      !/^[0-9]{9,18}$/.test(account) ? "account" : "",
      account !== f.again.replace(/[\s-]/g, "") ? "again" : "",
    ].filter(Boolean);
    setBad(errs);
    if (errs.length > 0) return;
    try {
      await change.mutateAsync({
        sellerId: s.seller_id,
        holder: f.holder.trim(),
        ifsc: f.ifsc.trim().toUpperCase(),
        accountNumber: account,
        key: `${formId}-${hashOf([f.ifsc, account])}`,
      });
      setF({ holder: "", ifsc: "", account: "", again: "" });
      setOpen(false);
      setSent(true);
    } catch (err) {
      setError(mapFinanceError(err));
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("bank.title")}</h2>
      {s.bank ? (
        <p>{t("bank.verified", { holder: s.bank.holder, last4: s.bank.last4 })}</p>
      ) : (
        <Alert variant="info">{t("bank.none")}</Alert>
      )}
      {s.bank_pending && s.bank_pending.status === "pending" ? (
        <Alert variant="info">
          {s.bank
            ? t("bank.changePending", { last4: s.bank_pending.last4 })
            : t("bank.pending", { last4: s.bank_pending.last4 })}
        </Alert>
      ) : null}
      {sent ? <Alert variant="success">{t("bank.changeSent")}</Alert> : null}
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      {open ? (
        <form onSubmit={(e) => void submit(e)} noValidate className="space-y-2">
          <p className="text-sm text-muted-foreground">{t("bank.changeNote")}</p>
          <Field
            label={t("bank.holder")}
            required
            {...(bad.includes("holder") ? { error: t("bank.invalid") } : {})}
          >
            {(control) => (
              <Input
                size="lg"
                autoComplete="off"
                maxLength={120}
                {...control}
                value={f.holder}
                onChange={set("holder")}
              />
            )}
          </Field>
          <Field
            label={t("bank.ifsc")}
            required
            {...(bad.includes("ifsc") ? { error: t("bank.invalid") } : {})}
          >
            {(control) => (
              <Input
                size="lg"
                autoComplete="off"
                maxLength={11}
                {...control}
                value={f.ifsc}
                onChange={set("ifsc")}
              />
            )}
          </Field>
          <Field
            label={t("bank.account")}
            required
            {...(bad.includes("account") ? { error: t("bank.invalid") } : {})}
          >
            {(control) => (
              <Input
                size="lg"
                inputMode="numeric"
                autoComplete="off"
                {...control}
                value={f.account}
                onChange={set("account")}
              />
            )}
          </Field>
          <Field
            label={t("bank.again")}
            required
            {...(bad.includes("again") ? { error: t("bank.mismatch") } : {})}
          >
            {(control) => (
              <Input
                size="lg"
                inputMode="numeric"
                autoComplete="off"
                {...control}
                value={f.again}
                onChange={set("again")}
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="lg" disabled={change.isPending}>
              {change.isPending ? t("request.sending") : t("bank.changeSend")}
            </Button>
            <Button type="button" variant="ghost" size="lg" onClick={() => setOpen(false)}>
              {t("bank.cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <Button
          variant="outline"
          onClick={() => {
            setSent(false);
            setOpen(true);
          }}
        >
          {s.bank ? t("bank.change") : t("bank.add")}
        </Button>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------
function Activity() {
  const t = useTranslations("finance");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useActivity();
  if (q.isError) return <Failed onRetry={() => void q.refetch()} />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Loading pending={q.isPending}>
      {items.length === 0 ? (
        <EmptyState title={t("activity.empty")} />
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("activity.intro")}</p>
          <ul className="space-y-2">
            {items.map((i) => {
              const amount =
                typeof i.detail.amount_paise === "number" ? i.detail.amount_paise : null;
              const ref =
                typeof i.detail.utr === "string"
                  ? i.detail.utr
                  : typeof i.detail.reference === "string"
                    ? i.detail.reference
                    : null;
              return (
                <li key={i.id}>
                  <Card className="space-y-0.5 p-3">
                    <p className="font-medium">
                      {t.has(`activity.action.${i.action.replace(/\./g, "_")}` as never)
                        ? t(`activity.action.${i.action.replace(/\./g, "_")}` as never)
                        : t("activity.action.other")}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {amount !== null ? <Money paise={amount} /> : null}
                      {ref ? ` ${t("statement.ref", { ref })}` : ""}
                    </p>
                    <p className="text-xs text-muted-foreground">{formatDateTime(i.at, locale)}</p>
                  </Card>
                </li>
              );
            })}
          </ul>
          {q.hasNextPage ? (
            <Button
              variant="outline"
              className="w-full"
              disabled={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              {q.isFetchingNextPage ? t("loading") : t("loadMore")}
            </Button>
          ) : null}
        </div>
      )}
    </Loading>
  );
}

// ---------------------------------------------------------------------------------------------------------
function Statement() {
  const t = useTranslations("finance");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useStatement();
  if (q.isError) return <Failed onRetry={() => void q.refetch()} />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Loading pending={q.isPending}>
      {items.length === 0 ? (
        <EmptyState title={t("statement.empty")} />
      ) : (
        <div className="space-y-3">
          <ul className="space-y-2">
            {items.map((l) => (
              <li key={l.line_id}>
                <Card className="flex items-start justify-between gap-3 p-3">
                  <div className="space-y-0.5">
                    <p className="font-medium">
                      {t.has(`statement.kind.${l.account}.${l.direction}` as never)
                        ? t(`statement.kind.${l.account}.${l.direction}` as never)
                        : t("statement.kind.other")}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {l.order_no ? t("statement.order", { order: l.order_no }) : null}
                      {l.reference ? ` ${t("statement.ref", { ref: l.reference })}` : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(l.at, locale)}
                      {l.status === "pending" ? ` · ${t("statement.pending")}` : ""}
                    </p>
                  </div>
                  <p className="font-semibold">
                    {l.direction === "C" ? "+" : "−"}
                    <Money paise={l.amount_paise} />
                  </p>
                </Card>
              </li>
            ))}
          </ul>
          {q.hasNextPage ? (
            <Button
              variant="outline"
              className="w-full"
              disabled={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              {q.isFetchingNextPage ? t("loading") : t("loadMore")}
            </Button>
          ) : null}
        </div>
      )}
    </Loading>
  );
}

// ---------------------------------------------------------------------------------------------------------
function Settlements() {
  const t = useTranslations("finance");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useRequests();
  if (q.isError) return <Failed onRetry={() => void q.refetch()} />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Loading pending={q.isPending}>
      {items.length === 0 ? (
        <EmptyState title={t("settlements.empty")} />
      ) : (
        <div className="space-y-3">
          <ul className="space-y-2">
            {items.map((r) => (
              <li key={r.id}>
                <Card className="space-y-1 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-lg font-semibold">
                      <Money paise={r.amount_paise} />
                    </p>
                    <span className="rounded-full border border-border bg-muted px-3 py-1 text-sm font-medium">
                      {t(`status.${r.status}` as never)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("settlements.requested", { when: formatDateTime(r.requested_at, locale) })}
                  </p>
                  {r.payout ? (
                    <p className="text-sm">
                      {t("settlements.paid", {
                        method: r.payout.method.toUpperCase(),
                        utr: r.payout.utr,
                        date: r.payout.transfer_date,
                      })}
                    </p>
                  ) : null}
                  {r.decision_reason ? (
                    <p className="text-sm text-muted-foreground">
                      {t("settlements.reason", { reason: r.decision_reason })}
                    </p>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
          {q.hasNextPage ? (
            <Button
              variant="outline"
              className="w-full"
              disabled={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              {q.isFetchingNextPage ? t("loading") : t("loadMore")}
            </Button>
          ) : null}
        </div>
      )}
    </Loading>
  );
}

// ---------------------------------------------------------------------------------------------------------
function CodAccount() {
  const t = useTranslations("finance");
  const q = useCod();
  if (q.isError) return <Failed onRetry={() => void q.refetch()} />;
  return (
    <Loading pending={q.isPending}>
      {q.data ? (
        <div className="space-y-4">
          <Card className="space-y-3 p-4">
            <h2 className="text-base font-semibold">{t("cod.title")}</h2>
            <dl className="space-y-3">
              <Stat
                label={t("cod.collected")}
                hint={t("cod.collectedHint", { count: q.data.totals.delivered_shipments })}
              >
                <Money paise={q.data.totals.collected_paise} />
              </Stat>
              <Stat label={t("cod.owed")} hint={t("cod.owedHint")}>
                <Money paise={q.data.totals.owed_paise} />
              </Stat>
              <Stat label={t("cod.outstanding")}>
                <Money paise={q.data.totals.outstanding_paise} />
              </Stat>
              <Stat label={t("cod.remitted")}>
                <Money paise={q.data.remitted_paise} />
              </Stat>
              <Stat label={t("cod.reconciled")}>
                <Money paise={q.data.reconciled_paise} />
              </Stat>
              {q.data.discrepancy_paise > 0 ? (
                <Stat label={t("cod.discrepancy")} hint={t("cod.discrepancyHint")}>
                  <Money paise={q.data.discrepancy_paise} />
                </Stat>
              ) : null}
            </dl>
            <p className="text-sm text-muted-foreground">{t("cod.howToPay")}</p>
          </Card>
          {q.data.receivables.length === 0 ? (
            <EmptyState title={t("cod.empty")} />
          ) : (
            <ul className="space-y-2">
              {q.data.receivables.map((r) => (
                <li key={r.shipment_id}>
                  <Card className="flex items-start justify-between gap-3 p-3">
                    <div>
                      <p className="font-medium">{t("statement.order", { order: r.order_no })}</p>
                      <p className="text-sm text-muted-foreground">
                        {t("cod.row", { collected: formatPaise(r.collected_paise, "en") })}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold">
                        <Money paise={r.outstanding_paise} />
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {t(`cod.status.${r.status}` as never)}
                      </p>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
          {q.data.remittances.length > 0 ? (
            <Card className="space-y-2 p-4">
              <h3 className="text-base font-semibold">{t("cod.paymentsTitle")}</h3>
              <ul className="space-y-1 text-sm">
                {q.data.remittances.map((m) => (
                  <li key={m.id} className="flex justify-between gap-2">
                    <span>
                      {m.method.toUpperCase()} · {m.reference} · {m.received_on}
                    </span>
                    <span>
                      <Money paise={m.amount_paise} /> · {t(`cod.remit.${m.status}` as never)}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      ) : null}
    </Loading>
  );
}

// ---------------------------------------------------------------------------------------------------------
function Deposit() {
  const t = useTranslations("finance");
  const q = useDeposit();
  const refund = useRequestDepositRefund();
  const [formId] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ amount?: boolean; reason?: boolean }>({});
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const [done, setDone] = useState(false);
  if (q.isError) return <Failed onRetry={() => void q.refetch()} />;
  return (
    <Loading pending={q.isPending}>
      {q.data
        ? (() => {
            const d = q.data;
            const submit = async (e: FormEvent) => {
              e.preventDefault();
              setError(null);
              setDone(false);
              const paise = rupeesToPaise(amount);
              const r = reason.trim();
              const errs = {
                amount: paise === null || paise < 1 || paise > d.refundable_paise,
                reason: r.length < 3 || r.length > 500,
              };
              setErrors(errs);
              if (errs.amount || errs.reason || paise === null) return;
              try {
                await refund.mutateAsync({
                  amountPaise: paise,
                  reason: r,
                  key: `${formId}-${hashOf([paise, r])}`,
                });
                setAmount("");
                setReason("");
                setDone(true);
              } catch (err) {
                setError(mapFinanceError(err));
              }
            };
            return (
              <div className="space-y-4">
                <Card className="space-y-3 p-4">
                  <h2 className="text-base font-semibold">{t("deposit.title")}</h2>
                  <dl className="space-y-3">
                    <Stat label={t("deposit.required")}>
                      {d.required_paise === null ? (
                        <span>{t("deposit.notSet")}</span>
                      ) : (
                        <Money paise={d.required_paise} />
                      )}
                    </Stat>
                    <Stat label={t("deposit.balance")}>
                      <Money paise={d.balance_paise} />
                    </Stat>
                    {d.outstanding_paise > 0 ? (
                      <Stat label={t("deposit.outstanding")} hint={t("deposit.outstandingHint")}>
                        <Money paise={d.outstanding_paise} />
                      </Stat>
                    ) : null}
                    <Stat label={t("deposit.refundable")} hint={t("deposit.refundableHint")}>
                      <Money paise={d.refundable_paise} />
                    </Stat>
                  </dl>
                  <p className="text-sm text-muted-foreground">{t("deposit.howToPay")}</p>
                </Card>

                {d.refundable_paise > 0 ? (
                  <Card className="space-y-2 p-4">
                    <h3 className="text-base font-semibold">{t("deposit.refundTitle")}</h3>
                    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-2">
                      {error ? (
                        <Alert variant="error">{t(`errors.${error}` as never)}</Alert>
                      ) : null}
                      {done ? <Alert variant="success">{t("deposit.refundSent")}</Alert> : null}
                      <Field
                        label={t("deposit.refundAmount")}
                        required
                        {...(errors.amount ? { error: t("request.amountInvalid") } : {})}
                      >
                        {(control) => (
                          <Input
                            size="lg"
                            inputMode="decimal"
                            {...control}
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                          />
                        )}
                      </Field>
                      <Field
                        label={t("deposit.reasonLabel")}
                        required
                        {...(errors.reason ? { error: t("deposit.reasonInvalid") } : {})}
                      >
                        {(control) => (
                          <Input
                            size="lg"
                            maxLength={500}
                            {...control}
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                          />
                        )}
                      </Field>
                      <Button type="submit" size="lg" disabled={refund.isPending}>
                        {refund.isPending ? t("request.sending") : t("deposit.refundSend")}
                      </Button>
                    </form>
                  </Card>
                ) : null}

                {d.requests.length > 0 ? (
                  <Card className="space-y-2 p-4">
                    <h3 className="text-base font-semibold">{t("deposit.requestsTitle")}</h3>
                    <ul className="space-y-1 text-sm">
                      {d.requests.map((r) => (
                        <li key={r.id} className="flex justify-between gap-2">
                          <span>
                            {t(`deposit.kind.${r.kind}` as never)} · {r.reason}
                          </span>
                          <span>
                            <Money paise={r.amount_paise} /> · {t(`status.${r.status}` as never)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                ) : null}

                {d.movements.length > 0 ? (
                  <Card className="space-y-2 p-4">
                    <h3 className="text-base font-semibold">{t("deposit.historyTitle")}</h3>
                    <ul className="space-y-1 text-sm">
                      {d.movements.map((m) => (
                        <li key={m.id} className="flex justify-between gap-2">
                          <span>
                            {t(`deposit.movement.${m.kind}` as never)}
                            {m.reference ? ` · ${m.reference}` : ""}
                            {m.kind === "forfeited" && m.reason ? ` · ${m.reason}` : ""}
                          </span>
                          <span>
                            {m.kind === "received" ? "+" : "−"}
                            <Money paise={m.amount_paise} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                ) : null}
              </div>
            );
          })()
        : null}
    </Loading>
  );
}

// ---------------------------------------------------------------------------------------------------------
/** The seller's Payments screen: balances, a settlement request, the statement, COD account and deposit. Everything here is a manual bank transfer. */
export function PaymentsView() {
  const t = useTranslations("finance");
  const [tab, setTab] = useState<Tab>("overview");
  const base = useId();
  const tabId = (k: Tab) => `${base}-tab-${k}`;
  // One panel draws the selected tab's content, so every tab controls that one panel (a per-tab id would point
  // five of the six tabs at an element that is not in the page).
  const panelId = `${base}-panel`;
  const refs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  // Arrow keys, Home and End move between the tabs (WAI-ARIA tabs pattern); only the selected tab is a tab stop.
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = TABS.indexOf(tab);
    let next = -1;
    if (e.key === "ArrowRight") next = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const k = TABS[next] as Tab;
    setTab(k);
    refs.current[k]?.focus();
  };

  return (
    <div className="space-y-4">
      <LinkedAccountNotice />
      <div role="tablist" aria-label={t("title")} className="flex flex-wrap gap-2">
        {TABS.map((k) => (
          <button
            key={k}
            ref={(el) => {
              refs.current[k] = el;
            }}
            id={tabId(k)}
            type="button"
            role="tab"
            aria-selected={tab === k}
            aria-controls={panelId}
            tabIndex={tab === k ? 0 : -1}
            onClick={() => setTab(k)}
            onKeyDown={onKeyDown}
            className={`min-h-12 rounded-full border px-4 text-sm font-medium ${
              tab === k
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background"
            }`}
          >
            {t(`tabs.${k}` as never)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={panelId} aria-labelledby={tabId(tab)} className="space-y-4">
        {tab === "overview" ? <Overview /> : null}
        {tab === "statement" ? <Statement /> : null}
        {tab === "settlements" ? <Settlements /> : null}
        {tab === "cod" ? <CodAccount /> : null}
        {tab === "deposit" ? <Deposit /> : null}
        {tab === "activity" ? <Activity /> : null}
      </div>
    </div>
  );
}
