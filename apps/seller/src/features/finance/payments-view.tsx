import { formatPaise } from "@korza/shared";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  FormMessage,
  Input,
  MoneyInput,
  Skeleton,
  StatusChip,
  Tabs,
  focusFirstInvalid,
  formatDate,
  formatDateTime,
  useDelayed,
  type Machine,
} from "@korza/ui";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { hashOf } from "../products/errors";
import { failedBeforeData, LoadMore } from "../shell/load-more";
import { useSellerToast } from "../shell/seller-page";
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

export type PaymentsTab = "overview" | "statement" | "settlements" | "cod" | "deposit" | "activity";
export const PAYMENT_TABS: PaymentsTab[] = [
  "overview",
  "statement",
  "settlements",
  "cod",
  "deposit",
  "activity",
];

function Money({ paise }: { paise: number }) {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return <span className="tabular-nums">{formatPaise(paise, locale)}</span>;
}

function Loading({ pending, children }: { pending: boolean; children: ReactNode }) {
  const show = useDelayed(pending);
  if (!pending) return <>{children}</>;
  return (
    <div className="space-y-3" aria-busy="true">
      {show ? (
        <>
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-24 w-full" />
        </>
      ) : null}
    </div>
  );
}

function Failed({ onRetry, retrying }: { onRetry: () => void; retrying?: boolean }) {
  const t = useTranslations("finance");
  return (
    <ErrorState
      headingLevel={2}
      title={t("errorTitle")}
      hint={t("errorHint")}
      retryLabel={t("retry")}
      onRetry={onRetry}
      retrying={retrying}
    />
  );
}

/** A finance status as a chip: the shared look per machine, the translated word, never a raw code (wave 1 T4). */
function FinanceStatus({
  machine,
  status,
  labelKey,
}: {
  machine: Machine;
  status: string;
  labelKey: string;
}) {
  const t = useTranslations("finance");
  return (
    <StatusChip
      machine={machine}
      status={status}
      label={t.has(labelKey as never) ? t(labelKey as never) : undefined}
      fallbackLabel={t("statusUnknown")}
      className="shrink-0"
    />
  );
}

function useStatusWord() {
  const t = useTranslations("finance");
  return (status: string) =>
    t.has(`status.${status}` as never) ? t(`status.${status}` as never) : t("statusUnknown");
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
  const locale = useLocale() === "hi" ? "hi" : "en";
  const statusWord = useStatusWord();
  const { toast } = useSellerToast();
  const formRef = useRef<HTMLFormElement>(null);
  const q = useSummary();
  const req = useRequestSettlement();
  const cancel = useCancelSettlement();
  const flashOn = useFlashEnabled();
  const flash = useFlashPayout();
  const [flashDone, setFlashDone] = useState(false);
  const [formId] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState<number | null>(null);
  const [amountError, setAmountError] = useState(false);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const [done, setDone] = useState(false);

  if (q.isError) return <Failed onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  return (
    <Loading pending={q.isPending}>
      {q.data
        ? (() => {
            const s = q.data;
            const max = formatPaise(s.available_paise, locale);
            const blocked = !s.bank || !!s.bank_pending;
            const submit = async (e: FormEvent) => {
              e.preventDefault();
              setError(null);
              setDone(false);
              const paise = amount;
              const bad = paise === null || paise < 1 || paise > s.available_paise;
              setAmountError(bad);
              if (bad || paise === null) {
                requestAnimationFrame(() => focusFirstInvalid(formRef.current));
                return;
              }
              try {
                await req.mutateAsync({ amountPaise: paise, key: `${formId}-${hashOf(paise)}` });
                setAmount(null);
                setDone(true);
                toast({ message: t("request.sent"), tone: "success" });
              } catch (err) {
                setError(mapFinanceError(err));
              }
            };
            // Test system only: the same request, completed at once with a test transfer reference (no real money).
            const submitFlash = async () => {
              setError(null);
              setDone(false);
              setFlashDone(false);
              const paise = amount;
              const bad = paise === null || paise < 1 || paise > s.available_paise;
              setAmountError(bad);
              if (bad || paise === null) {
                requestAnimationFrame(() => focusFirstInvalid(formRef.current));
                return;
              }
              try {
                await flash.mutateAsync({ amountPaise: paise, key: `${formId}-f${hashOf(paise)}` });
                setAmount(null);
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
                          amount: formatPaise(s.open_request.amount_paise, locale),
                          status: statusWord(s.open_request.status),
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
                          {t("request.routeHeld", {
                            amount: formatPaise(s.held_paise ?? 0, locale),
                          })}
                        </p>
                      ) : null}
                    </div>
                  ) : blocked || s.available_paise < 1 ? (
                    // Say why a payout cannot be asked for now, instead of a greyed-out form (wave 1 T7).
                    <p className="text-sm text-muted-foreground">
                      {blocked ? t("request.blockedNoBank") : t("request.blockedNothing")}
                    </p>
                  ) : (
                    <form
                      ref={formRef}
                      onSubmit={(e) => void submit(e)}
                      noValidate
                      className="space-y-2"
                    >
                      <Field
                        label={t("request.amount")}
                        hint={t("request.amountHint", { max })}
                        required
                        {...(amountError ? { error: t("request.amountInvalid", { max }) } : {})}
                      >
                        {(control) => (
                          <MoneyInput
                            size="lg"
                            {...control}
                            valuePaise={amount}
                            onValuePaiseChange={setAmount}
                          />
                        )}
                      </Field>
                      <FormMessage tone={error ? "error" : "success"}>
                        {error
                          ? t(`errors.${error}` as never)
                          : done
                            ? t("request.sent")
                            : flashDone
                              ? t("request.flashDone")
                              : null}
                      </FormMessage>
                      <Button type="submit" size="lg" disabled={req.isPending}>
                        {req.isPending ? t("request.sending") : t("request.send")}
                      </Button>
                      {flashOn.data === true ? (
                        <div className="space-y-1">
                          <Button
                            type="button"
                            size="lg"
                            variant="outline"
                            disabled={flash.isPending}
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
  const formRef = useRef<HTMLFormElement>(null);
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
    if (errs.length > 0) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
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
      {open ? (
        <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-2">
          <p className="text-sm text-muted-foreground">{t("bank.changeNote")}</p>
          <Field
            label={t("bank.holder")}
            required
            {...(bad.includes("holder") ? { error: t("bank.errors.holder") } : {})}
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
            {...(bad.includes("ifsc") ? { error: t("bank.errors.ifsc") } : {})}
          >
            {(control) => (
              <Input
                size="lg"
                autoComplete="off"
                maxLength={11}
                autoCapitalize="characters"
                {...control}
                value={f.ifsc}
                onChange={set("ifsc")}
              />
            )}
          </Field>
          <Field
            label={t("bank.account")}
            required
            {...(bad.includes("account") ? { error: t("bank.errors.account") } : {})}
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
          <FormMessage tone="error">{error ? t(`errors.${error}` as never) : null}</FormMessage>
          <div className="flex flex-wrap gap-2">
            {/* Outline: the payout request keeps the one filled button of the overview. */}
            <Button type="submit" variant="outline" size="lg" disabled={change.isPending}>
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
  if (failedBeforeData(q))
    return <Failed onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Loading pending={!q.data}>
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
          <LoadMore
            hasNextPage={q.hasNextPage}
            isFetchingNextPage={q.isFetchingNextPage}
            isFetchNextPageError={q.isFetchNextPageError}
            fetchNextPage={() => q.fetchNextPage()}
          />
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
  if (failedBeforeData(q))
    return <Failed onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Loading pending={!q.data}>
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
          <LoadMore
            hasNextPage={q.hasNextPage}
            isFetchingNextPage={q.isFetchingNextPage}
            isFetchNextPageError={q.isFetchNextPageError}
            fetchNextPage={() => q.fetchNextPage()}
          />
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
  if (failedBeforeData(q))
    return <Failed onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Loading pending={!q.data}>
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
                    <FinanceStatus
                      machine="settlement_request"
                      status={r.status}
                      labelKey={`status.${r.status}`}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("settlements.requested", { when: formatDateTime(r.requested_at, locale) })}
                  </p>
                  {r.payout ? (
                    <p className="text-sm">
                      {t("settlements.paid", {
                        method: r.payout.method.toUpperCase(),
                        utr: r.payout.utr,
                        date: formatDate(r.payout.transfer_date, locale),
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
          <LoadMore
            hasNextPage={q.hasNextPage}
            isFetchingNextPage={q.isFetchingNextPage}
            isFetchNextPageError={q.isFetchNextPageError}
            fetchNextPage={() => q.fetchNextPage()}
          />
        </div>
      )}
    </Loading>
  );
}

// ---------------------------------------------------------------------------------------------------------
function CodAccount() {
  const t = useTranslations("finance");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useCod();
  if (q.isError) return <Failed onRetry={() => void q.refetch()} retrying={q.isFetching} />;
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
          <h2 className="text-base font-semibold">{t("cod.ordersTitle")}</h2>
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
                        {t("cod.row", { collected: formatPaise(r.collected_paise, locale) })}
                      </p>
                    </div>
                    <div className="space-y-1 text-right">
                      <p className="font-semibold">
                        <Money paise={r.outstanding_paise} />
                      </p>
                      <FinanceStatus
                        machine="cod_remittance"
                        status={r.status}
                        labelKey={`cod.status.${r.status}`}
                      />
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
          {q.data.remittances.length > 0 ? (
            <Card className="space-y-2 p-4">
              <h2 className="text-base font-semibold">{t("cod.paymentsTitle")}</h2>
              <ul className="divide-y divide-border text-sm">
                {q.data.remittances.map((m) => (
                  <li key={m.id} className="flex items-start justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block break-words">
                        {m.method.toUpperCase()} · {m.reference}
                      </span>
                      <span className="block text-muted-foreground">
                        {formatDate(m.received_on, locale)}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-medium">
                        <Money paise={m.amount_paise} />
                      </span>
                      <span className="block text-muted-foreground">
                        {t.has(`cod.remit.${m.status}` as never)
                          ? t(`cod.remit.${m.status}` as never)
                          : t("statusUnknown")}
                      </span>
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
  const locale = useLocale() === "hi" ? "hi" : "en";
  const { toast } = useSellerToast();
  const formRef = useRef<HTMLFormElement>(null);
  const q = useDeposit();
  const refund = useRequestDepositRefund();
  const [formId] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ amount?: boolean; reason?: boolean }>({});
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const [done, setDone] = useState(false);
  if (q.isError) return <Failed onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  return (
    <Loading pending={q.isPending}>
      {q.data
        ? (() => {
            const d = q.data;
            const max = formatPaise(d.refundable_paise, locale);
            const submit = async (e: FormEvent) => {
              e.preventDefault();
              setError(null);
              setDone(false);
              const paise = amount;
              const r = reason.trim();
              const errs = {
                amount: paise === null || paise < 1 || paise > d.refundable_paise,
                reason: r.length < 3 || r.length > 500,
              };
              setErrors(errs);
              if (errs.amount || errs.reason || paise === null) {
                requestAnimationFrame(() => focusFirstInvalid(formRef.current));
                return;
              }
              try {
                await refund.mutateAsync({
                  amountPaise: paise,
                  reason: r,
                  key: `${formId}-${hashOf([paise, r])}`,
                });
                setAmount(null);
                setReason("");
                setDone(true);
                toast({ message: t("deposit.refundSent"), tone: "success" });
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
                    <h2 className="text-base font-semibold">{t("deposit.refundTitle")}</h2>
                    <form
                      ref={formRef}
                      onSubmit={(e) => void submit(e)}
                      noValidate
                      className="space-y-2"
                    >
                      <Field
                        label={t("deposit.refundAmount")}
                        required
                        {...(errors.amount
                          ? { error: t("deposit.refundAmountInvalid", { max }) }
                          : {})}
                      >
                        {(control) => (
                          <MoneyInput
                            size="lg"
                            {...control}
                            valuePaise={amount}
                            onValuePaiseChange={setAmount}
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
                      <FormMessage tone={error ? "error" : "success"}>
                        {error
                          ? t(`errors.${error}` as never)
                          : done
                            ? t("deposit.refundSent")
                            : null}
                      </FormMessage>
                      <Button type="submit" size="lg" disabled={refund.isPending}>
                        {refund.isPending ? t("request.sending") : t("deposit.refundSend")}
                      </Button>
                    </form>
                  </Card>
                ) : null}

                {d.requests.length > 0 ? (
                  <Card className="space-y-2 p-4">
                    <h2 className="text-base font-semibold">{t("deposit.requestsTitle")}</h2>
                    <ul className="divide-y divide-border text-sm">
                      {d.requests.map((r) => (
                        <li key={r.id} className="flex items-start justify-between gap-3 py-2">
                          <span className="min-w-0 break-words">
                            {t(`deposit.kind.${r.kind}` as never)} · {r.reason}
                          </span>
                          <span className="shrink-0 space-y-1 text-right">
                            <span className="block font-medium">
                              <Money paise={r.amount_paise} />
                            </span>
                            <FinanceStatus
                              machine="settlement_request"
                              status={r.status}
                              labelKey={`status.${r.status}`}
                            />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                ) : null}

                {d.movements.length > 0 ? (
                  <Card className="space-y-2 p-4">
                    <h2 className="text-base font-semibold">{t("deposit.historyTitle")}</h2>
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
/**
 * The seller's Payments screen: balances, a settlement request, the statement, COD account and deposit. Everything
 * here is a manual bank transfer. One shared Tabs strip (a single scrolling row, not two wrapped rows); the selected
 * tab lives in the URL (?tab=) so Back and a reload keep it.
 */
export function PaymentsView({
  tab = "overview",
  onTabChange,
}: {
  tab?: PaymentsTab;
  onTabChange?: (tab: PaymentsTab) => void;
}) {
  const t = useTranslations("finance");
  const [own, setOwn] = useState<PaymentsTab>(tab);
  const current = onTabChange ? tab : own;
  return (
    <div className="space-y-4">
      <LinkedAccountNotice />
      <Tabs
        label={t("title")}
        tabs={PAYMENT_TABS.map((k) => ({ value: k, label: t(`tabs.${k}` as never) }))}
        value={current}
        onValueChange={onTabChange ?? setOwn}
        panelClassName="space-y-4"
      >
        {current === "overview" ? <Overview /> : null}
        {current === "statement" ? <Statement /> : null}
        {current === "settlements" ? <Settlements /> : null}
        {current === "cod" ? <CodAccount /> : null}
        {current === "deposit" ? <Deposit /> : null}
        {current === "activity" ? <Activity /> : null}
      </Tabs>
    </div>
  );
}
