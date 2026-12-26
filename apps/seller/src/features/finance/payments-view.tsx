import { formatPaise } from "@korza/shared";
import {
  Alert,
  BadgeCheck,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  FormMessage,
  Input,
  MoneyInput,
  Package,
  Percent,
  ReceiptText,
  ShieldCheck,
  Skeleton,
  StatusChip,
  Tabs,
  Truck,
  Wallet,
  cn,
  focusFirstInvalid,
  formatDate,
  formatDateTime,
  useDelayed,
  type Machine,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { hashOf } from "../products/errors";
import { failedBeforeData, LoadMore } from "../shell/load-more";
import { useSellerToast } from "../shell/seller-page";
import { useNotOwnerHint } from "../auth/owner-hint";
import { LinkedAccountNotice } from "./linked-account-notice";
import {
  downloadText,
  fetchWholeStatement,
  istStamp,
  statementCsv,
  type StatementLine,
} from "./statement-csv";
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

/** One KPI tile: icon chip, big tabular-nums figure, optional hint. `cardTone` highlights the whole card (the headline balance, or a warning when there is something to act on); `chipTone` always colours the icon chip. */
function Kpi({
  icon: Icon,
  chipTone,
  cardTone,
  label,
  hint,
  className,
  children,
}: {
  icon: typeof Wallet;
  chipTone: string;
  cardTone?: string | undefined;
  className?: string | undefined;
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "space-y-2 rounded-2xl border p-4 md:p-5",
        cardTone ?? "border-border bg-card",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-muted-foreground">{label}</span>
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex size-8 shrink-0 items-center justify-center rounded-lg",
            chipTone,
          )}
        >
          <Icon className="size-4" />
        </span>
      </div>
      <p className="text-2xl font-semibold tabular-nums">{children}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

// A small set of semantic-token pills for what has no StatusChip machine: COD payments you sent
// (recorded, reconciled, discrepancy) and the "test mode" label. Settlement and deposit requests use
// the `settlement_request` machine and COD rows the `cod_remittance` machine (FinanceStatus).
type Tone = "success" | "warning" | "destructive" | "info" | "muted";
const PILL_TONE: Record<Tone, string> = {
  success: "border-success/50 bg-success/10 text-success",
  warning: "border-warning/50 bg-warning/10 text-warning",
  destructive: "border-destructive/50 bg-destructive/10 text-destructive",
  info: "border-info/50 bg-info/10 text-info",
  muted: "border-border bg-muted text-muted-foreground",
};
function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm font-medium",
        PILL_TONE[tone],
      )}
    >
      {children}
    </span>
  );
}
const COD_REMIT_TONE: Record<string, Tone> = {
  recorded: "info",
  reconciled: "success",
  discrepancy: "destructive",
};

// ---------------------------------------------------------------------------------------------------------
// Overview ordering (see Overview): classes are constants so a test can pin them.
export const AVAILABLE_KPI = "order-first col-span-2 lg:order-none lg:col-span-3";
export const OTHER_KPI = "order-3 lg:order-none lg:col-span-3";
export const REQUEST_CARD = "order-2 col-span-2 lg:order-last lg:col-span-7 lg:col-start-1";
export const BANK_SLOT = "order-4 col-span-2 lg:order-last lg:col-span-5";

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
  const notOwner = useNotOwnerHint();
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
            const canUseMax = s.available_paise > 0 && !s.open_request;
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
              // One grid. On a phone the order is: what you can ask for, the payout request, the other
              // numbers, the bank account. From lg up the numbers sit in one row above the request and bank.
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-12 lg:gap-5">
                <Kpi
                  icon={Wallet}
                  chipTone="bg-primary/10 text-primary"
                  cardTone="border-primary/40 bg-primary/5"
                  className={AVAILABLE_KPI}
                  label={t("overview.available")}
                  hint={t("overview.availableHint")}
                >
                  <Money paise={s.available_paise} />
                </Kpi>
                <Kpi
                  icon={ReceiptText}
                  chipTone="bg-success/10 text-success"
                  className={OTHER_KPI}
                  label={t("overview.payable")}
                >
                  <Money paise={s.payable_paise} />
                </Kpi>
                <Kpi
                  icon={Percent}
                  chipTone={
                    s.receivable_paise > 0
                      ? "bg-warning/10 text-warning"
                      : "bg-muted text-muted-foreground"
                  }
                  cardTone={s.receivable_paise > 0 ? "border-warning/40 bg-warning/5" : undefined}
                  className={OTHER_KPI}
                  label={t("overview.receivable")}
                  hint={t("overview.receivableHint")}
                >
                  <Money paise={s.receivable_paise} />
                </Kpi>
                {s.reserved_paise > 0 ? (
                  <Kpi
                    icon={Package}
                    chipTone="bg-muted text-muted-foreground"
                    className={OTHER_KPI}
                    label={t("overview.reserved")}
                  >
                    <Money paise={s.reserved_paise} />
                  </Kpi>
                ) : null}
                {s.in_progress_prepaid_net_paise > 0 ? (
                  <Kpi
                    icon={Truck}
                    chipTone="bg-info/10 text-info"
                    className={OTHER_KPI}
                    label={t("overview.pending")}
                    hint={t("overview.pendingHint")}
                  >
                    <Money paise={s.in_progress_prepaid_net_paise} />
                  </Kpi>
                ) : null}

                <Card
                  data-testid="payout-request-card"
                  className={cn("space-y-3 rounded-2xl p-5 md:p-6", REQUEST_CARD)}
                >
                  <h2 className="text-base font-semibold">{t("request.title")}</h2>
                  {s.open_request ? (
                    <>
                      <Alert variant="info">
                        {t("request.open", {
                          amount: formatPaise(s.open_request.amount_paise, locale),
                          status: statusWord(s.open_request.status),
                        })}
                      </Alert>
                      {s.open_request.status === "pending" && !notOwner ? (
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
                  ) : notOwner ? (
                    // Staff see why there is no form instead of a request that fails on submit (class A 14).
                    <p className="text-sm text-muted-foreground">{t("ownerOnly.request")}</p>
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
                      className="space-y-3"
                    >
                      <Field
                        label={t("request.amount")}
                        hint={t("request.amountHint", { max })}
                        required
                        {...(amountError ? { error: t("request.amountInvalid", { max }) } : {})}
                      >
                        {(control) => (
                          <div className="flex gap-2">
                            <MoneyInput
                              size="lg"
                              className="flex-1"
                              {...control}
                              valuePaise={amount}
                              onValuePaiseChange={setAmount}
                            />
                            {canUseMax ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="lg"
                                onClick={() => setAmount(s.available_paise)}
                              >
                                {t("request.useMax")}
                              </Button>
                            ) : null}
                          </div>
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
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              size="lg"
                              variant="outline"
                              disabled={flash.isPending}
                              onClick={() => void submitFlash()}
                            >
                              {flash.isPending ? t("request.flashing") : t("request.flash")}
                            </Button>
                            <Pill tone="warning">{t("request.testMode")}</Pill>
                          </div>
                          <p className="text-sm text-muted-foreground">{t("request.flashHint")}</p>
                        </div>
                      ) : null}
                      <p className="text-sm text-muted-foreground">{t("request.manualNote")}</p>
                    </form>
                  )}
                </Card>

                <div className={BANK_SLOT}>
                  <BankCard summary={s} />
                </div>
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
  const notOwner = useNotOwnerHint();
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
    <Card className="h-full space-y-3 rounded-2xl p-5 md:p-6">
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
      ) : notOwner ? (
        <p className="text-sm text-muted-foreground">{t("ownerOnly.bank")}</p>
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

          <Card className="hidden overflow-hidden rounded-2xl md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">{t("tabs.activity")}</caption>
                <thead>
                  <tr className="border-b border-border bg-secondary/40 text-left text-muted-foreground">
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t("columns.date")}
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t("columns.action")}
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t("columns.reference")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">
                      {t("columns.amount")}
                    </th>
                  </tr>
                </thead>
                <tbody>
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
                      <tr key={i.id} className="border-b border-border last:border-0">
                        <td className="px-4 py-3">
                          <time dateTime={i.at} className="block tabular-nums">
                            {formatDateTime(i.at, locale)}
                          </time>
                        </td>
                        <td className="px-4 py-3 font-medium">
                          {t.has(`activity.action.${i.action.replace(/\./g, "_")}` as never)
                            ? t(`activity.action.${i.action.replace(/\./g, "_")}` as never)
                            : t("activity.action.other")}
                        </td>
                        <td className="px-4 py-3">{ref ? t("statement.ref", { ref }) : "—"}</td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {amount !== null ? <Money paise={amount} /> : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <ul className="space-y-2 md:hidden">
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
                  <Card className="space-y-0.5 rounded-2xl p-3">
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
/** The prefilled ticket a statement line opens (class A 11): payment category, the line's facts, the seller writes the question. */
function useQuestionSearch() {
  const t = useTranslations("finance");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const kindOf = useStatementKind();
  return (l: StatementLine) => {
    const date = formatDateTime(l.at, locale);
    return {
      new: true as const,
      category: "payment_refund",
      subject: t("statement.questionSubject", { date }),
      body: t("statement.questionBody", {
        date,
        kind: kindOf(l),
        amount: `${l.direction === "C" ? "+" : "−"}${formatPaise(l.amount_paise, locale)}`,
        order: l.order_no ?? "—",
        ref: l.reference ?? "—",
      }),
    };
  };
}

function useStatementKind() {
  const t = useTranslations("finance");
  return (l: StatementLine) =>
    t.has(`statement.kind.${l.account}.${l.direction}` as never)
      ? t(`statement.kind.${l.account}.${l.direction}` as never)
      : t("statement.kind.other");
}

/** "Download statement (CSV)": every line, not only the loaded pages, read page by page when asked. */
function StatementDownload() {
  const t = useTranslations("finance");
  const kindOf = useStatementKind();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const { lines, truncated } = await fetchWholeStatement();
      const csv = statementCsv(
        lines,
        {
          header: [
            t("statement.csv.date"),
            t("statement.csv.entry"),
            t("statement.csv.order"),
            t("statement.csv.reference"),
            t("statement.csv.amount"),
            t("statement.csv.status"),
          ],
          kind: kindOf,
          status: (l) =>
            l.status === "pending" ? t("statement.pending") : t("statement.csv.recorded"),
          truncatedNote: t("statement.csv.truncated", { count: lines.length }),
        },
        truncated,
      );
      downloadText(csv, `statement-${istStamp(new Date().toISOString()).slice(0, 10)}.csv`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="lg" disabled={busy} onClick={() => void run()}>
        {busy ? t("statement.downloading") : t("statement.download")}
      </Button>
      <FormMessage tone="error">{failed ? t("statement.downloadFailed") : null}</FormMessage>
    </div>
  );
}

function QuestionLink({ line, className }: { line: StatementLine; className?: string }) {
  const t = useTranslations("finance");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const kindOf = useStatementKind();
  const searchFor = useQuestionSearch();
  return (
    <Link
      to="/support"
      search={searchFor(line)}
      // The visible words start the name; the rest says which line (several links share the visible words).
      aria-label={t("statement.questionLabel", {
        kind: kindOf(line),
        date: formatDateTime(line.at, locale),
      })}
      className={cn(
        "inline-flex min-h-12 items-center text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        className,
      )}
    >
      {t("statement.question")}
    </Link>
  );
}

function Statement() {
  const t = useTranslations("finance");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const kindOf = useStatementKind();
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
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="max-w-prose text-sm text-muted-foreground">{t("statement.intro")}</p>
            <StatementDownload />
          </div>
          <Card className="hidden overflow-hidden rounded-2xl md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">{t("tabs.statement")}</caption>
                <thead>
                  <tr className="border-b border-border bg-secondary/40 text-left text-muted-foreground">
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t("columns.date")}
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t("columns.type")}
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t("columns.reference")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">
                      {t("columns.amount")}
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      <span className="sr-only">{t("columns.help")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((l) => (
                    <tr key={l.line_id} className="border-b border-border last:border-0">
                      <td className="px-4 py-3">
                        <time dateTime={l.at} className="block tabular-nums">
                          {formatDateTime(l.at, locale)}
                        </time>
                        {l.status === "pending" ? (
                          <p className="text-xs text-muted-foreground">{t("statement.pending")}</p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">{kindOf(l)}</td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {l.order_no ? t("statement.order", { order: l.order_no }) : null}
                        {l.reference ? ` ${t("statement.ref", { ref: l.reference })}` : null}
                      </td>
                      <td
                        className={cn(
                          "px-4 py-3 text-right font-medium tabular-nums",
                          l.direction === "C" ? "text-success" : undefined,
                        )}
                      >
                        {l.direction === "C" ? "+" : "−"}
                        <Money paise={l.amount_paise} />
                      </td>
                      <td className="px-4 py-1 text-right">
                        <QuestionLink line={l} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <ul className="space-y-2 md:hidden">
            {items.map((l) => (
              <li key={l.line_id}>
                <Card className="space-y-1 rounded-2xl p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="font-medium">{kindOf(l)}</p>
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
                  </div>
                  <QuestionLink line={l} />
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
          <Card className="hidden overflow-hidden rounded-2xl md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">{t("tabs.settlements")}</caption>
                <thead>
                  <tr className="border-b border-border bg-secondary/40 text-left text-muted-foreground">
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t("columns.date")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">
                      {t("columns.amount")}
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t("columns.status")}
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t("columns.detail")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <tr key={r.id} className="border-b border-border last:border-0">
                      <td className="px-4 py-3">
                        <time dateTime={r.requested_at} className="block tabular-nums">
                          {formatDateTime(r.requested_at, locale)}
                        </time>
                      </td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums">
                        <Money paise={r.amount_paise} />
                      </td>
                      <td className="px-4 py-3">
                        <FinanceStatus
                          machine="settlement_request"
                          status={r.status}
                          labelKey={`status.${r.status}`}
                        />
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {r.payout
                          ? t("settlements.paid", {
                              method: r.payout.method.toUpperCase(),
                              utr: r.payout.utr,
                              date: formatDate(r.payout.transfer_date, locale),
                            })
                          : r.decision_reason
                            ? t("settlements.reason", { reason: r.decision_reason })
                            : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <ul className="space-y-2 md:hidden">
            {items.map((r) => (
              <li key={r.id}>
                <Card className="space-y-1 rounded-2xl p-3">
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
          <div className="space-y-3">
            <h2 className="text-base font-semibold">{t("cod.title")}</h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi
                icon={Wallet}
                chipTone="bg-primary/10 text-primary"
                label={t("cod.collected")}
                hint={t("cod.collectedHint", { count: q.data.totals.delivered_shipments })}
              >
                <Money paise={q.data.totals.collected_paise} />
              </Kpi>
              <Kpi
                icon={Percent}
                chipTone="bg-warning/10 text-warning"
                label={t("cod.owed")}
                hint={t("cod.owedHint")}
              >
                <Money paise={q.data.totals.owed_paise} />
              </Kpi>
              <Kpi
                icon={ReceiptText}
                chipTone="bg-muted text-muted-foreground"
                label={t("cod.outstanding")}
              >
                <Money paise={q.data.totals.outstanding_paise} />
              </Kpi>
              <Kpi
                icon={BadgeCheck}
                chipTone="bg-success/10 text-success"
                label={t("cod.remitted")}
              >
                <Money paise={q.data.remitted_paise} />
              </Kpi>
              <Kpi
                icon={ShieldCheck}
                chipTone="bg-success/10 text-success"
                label={t("cod.reconciled")}
              >
                <Money paise={q.data.reconciled_paise} />
              </Kpi>
              {q.data.discrepancy_paise > 0 ? (
                <Kpi
                  icon={ReceiptText}
                  chipTone="bg-warning/10 text-warning"
                  cardTone="border-warning/40 bg-warning/5"
                  label={t("cod.discrepancy")}
                  hint={t("cod.discrepancyHint")}
                >
                  <Money paise={q.data.discrepancy_paise} />
                </Kpi>
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground">{t("cod.howToPay")}</p>
          </div>

          <h2 className="text-base font-semibold">{t("cod.ordersTitle")}</h2>
          {q.data.receivables.length === 0 ? (
            <EmptyState title={t("cod.empty")} />
          ) : (
            <ul className="space-y-2">
              {q.data.receivables.map((r) => (
                <li key={r.shipment_id}>
                  <Card className="flex items-start justify-between gap-3 rounded-2xl p-3">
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
            <Card className="space-y-2 rounded-2xl p-4">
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
                    <span className="flex shrink-0 flex-col items-end gap-1 text-right">
                      <span className="font-medium">
                        <Money paise={m.amount_paise} />
                      </span>
                      <Pill tone={COD_REMIT_TONE[m.status] ?? "muted"}>
                        {t.has(`cod.remit.${m.status}` as never)
                          ? t(`cod.remit.${m.status}` as never)
                          : t("statusUnknown")}
                      </Pill>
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
  const notOwner = useNotOwnerHint();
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
                <div className="space-y-3">
                  <h2 className="text-base font-semibold">{t("deposit.title")}</h2>
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <Kpi
                      icon={ReceiptText}
                      chipTone="bg-muted text-muted-foreground"
                      label={t("deposit.required")}
                    >
                      {d.required_paise === null ? (
                        <span>{t("deposit.notSet")}</span>
                      ) : (
                        <Money paise={d.required_paise} />
                      )}
                    </Kpi>
                    <Kpi
                      icon={Wallet}
                      chipTone="bg-primary/10 text-primary"
                      label={t("deposit.balance")}
                    >
                      <Money paise={d.balance_paise} />
                    </Kpi>
                    {d.outstanding_paise > 0 ? (
                      <Kpi
                        icon={Percent}
                        chipTone="bg-warning/10 text-warning"
                        cardTone="border-warning/40 bg-warning/5"
                        label={t("deposit.outstanding")}
                        hint={t("deposit.outstandingHint")}
                      >
                        <Money paise={d.outstanding_paise} />
                      </Kpi>
                    ) : null}
                    <Kpi
                      icon={BadgeCheck}
                      chipTone="bg-success/10 text-success"
                      label={t("deposit.refundable")}
                      hint={t("deposit.refundableHint")}
                    >
                      <Money paise={d.refundable_paise} />
                    </Kpi>
                  </div>
                  <p className="text-sm text-muted-foreground">{t("deposit.howToPay")}</p>
                </div>

                {d.refundable_paise > 0 && notOwner ? (
                  <Card className="space-y-2 rounded-2xl p-5 md:p-6">
                    <h2 className="text-base font-semibold">{t("deposit.refundTitle")}</h2>
                    <p className="text-sm text-muted-foreground">{t("ownerOnly.deposit")}</p>
                  </Card>
                ) : d.refundable_paise > 0 ? (
                  <Card className="space-y-2 rounded-2xl p-5 md:p-6">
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
                  <div className="space-y-2">
                    <h2 className="text-base font-semibold">{t("deposit.requestsTitle")}</h2>
                    <Card className="hidden overflow-hidden rounded-2xl md:block">
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <caption className="sr-only">{t("deposit.requestsTitle")}</caption>
                          <thead>
                            <tr className="border-b border-border bg-secondary/40 text-left text-muted-foreground">
                              <th scope="col" className="px-4 py-3 font-medium">
                                {t("columns.date")}
                              </th>
                              <th scope="col" className="px-4 py-3 font-medium">
                                {t("columns.type")}
                              </th>
                              <th scope="col" className="px-4 py-3 font-medium">
                                {t("columns.reason")}
                              </th>
                              <th scope="col" className="px-4 py-3 text-right font-medium">
                                {t("columns.amount")}
                              </th>
                              <th scope="col" className="px-4 py-3 font-medium">
                                {t("columns.status")}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {d.requests.map((r) => (
                              <tr key={r.id} className="border-b border-border last:border-0">
                                <td className="px-4 py-3">
                                  <time dateTime={r.created_at} className="block tabular-nums">
                                    {formatDateTime(r.created_at, locale)}
                                  </time>
                                </td>
                                <td className="px-4 py-3">
                                  {t(`deposit.kind.${r.kind}` as never)}
                                </td>
                                <td className="px-4 py-3 text-muted-foreground">{r.reason}</td>
                                <td className="px-4 py-3 text-right font-medium tabular-nums">
                                  <Money paise={r.amount_paise} />
                                </td>
                                <td className="px-4 py-3">
                                  <FinanceStatus
                                    machine="settlement_request"
                                    status={r.status}
                                    labelKey={`status.${r.status}`}
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                    <ul className="divide-y divide-border text-sm md:hidden">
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
                  </div>
                ) : null}

                {d.movements.length > 0 ? (
                  <div className="space-y-2">
                    <h2 className="text-base font-semibold">{t("deposit.historyTitle")}</h2>
                    <Card className="hidden overflow-hidden rounded-2xl md:block">
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <caption className="sr-only">{t("deposit.historyTitle")}</caption>
                          <thead>
                            <tr className="border-b border-border bg-secondary/40 text-left text-muted-foreground">
                              <th scope="col" className="px-4 py-3 font-medium">
                                {t("columns.date")}
                              </th>
                              <th scope="col" className="px-4 py-3 font-medium">
                                {t("columns.type")}
                              </th>
                              <th scope="col" className="px-4 py-3 font-medium">
                                {t("columns.reference")}
                              </th>
                              <th scope="col" className="px-4 py-3 text-right font-medium">
                                {t("columns.amount")}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {d.movements.map((m) => (
                              <tr key={m.id} className="border-b border-border last:border-0">
                                <td className="px-4 py-3">
                                  <time dateTime={m.at} className="block tabular-nums">
                                    {formatDateTime(m.at, locale)}
                                  </time>
                                </td>
                                <td className="px-4 py-3">
                                  {t(`deposit.movement.${m.kind}` as never)}
                                </td>
                                <td className="px-4 py-3 text-muted-foreground">
                                  {m.reference ?? (m.kind === "forfeited" ? m.reason : null) ?? "—"}
                                </td>
                                <td
                                  className={cn(
                                    "px-4 py-3 text-right font-medium tabular-nums",
                                    m.kind === "received" ? "text-success" : undefined,
                                  )}
                                >
                                  {m.kind === "received" ? "+" : "−"}
                                  <Money paise={m.amount_paise} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                    <ul className="space-y-1 text-sm md:hidden">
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
                  </div>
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
