import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  FilterPills,
  Input,
  Select,
  Skeleton,
  StatusChip,
  Tabs,
  humaniseCode,
  useDelayed,
  type Machine,
} from "@korza/ui";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { DeskForbidden, DeskQueryError } from "../shell/admin-page";
import { useFinanceAccess, type FinanceTab } from "./access";
import * as api from "./api";
import { mapFinanceError, type FinanceErrorKey } from "./errors";
import {
  ConfirmAct,
  MiniForm,
  ReasonDialog,
  paiseOf,
  useFinanceFormat,
  type FieldDef,
} from "./form-kit";
import { CodRefunds } from "./cod-refunds";
import { GoLive } from "./go-live";
import {
  useAudit,
  useCodAccounts,
  useDeadLetters,
  useDepositQueue,
  useFinanceAction,
  useFlashEnabled,
  useManualRefunds,
  usePaymentsAlerts,
  usePaymentsOverview,
  useQueue,
  useSellerFinance,
} from "./hooks";
import { LinkedAccounts } from "./linked-accounts";
import { hashOf } from "./money";
import { DisputeDesk, Reconciliation } from "./payments-desks";
import type {
  ManualRefund,
  PaymentsAlerts,
  PaymentsOverview,
  QueueItem,
  TransferRow,
} from "./schema";
import { ShopPicker, type Shop } from "./shop-picker";
import { DepositDetail, PayoutModeSection } from "./shop-money";

// ---------------------------------------------------------------------------------------------------------
// Shared states

/** A skeleton about as tall as a short list, shown only when loading takes a moment (no flash, little shift). */
function Pending({ pending, children }: { pending: boolean; children: ReactNode }) {
  const show = useDelayed(pending);
  if (!pending) return <>{children}</>;
  return show ? <Skeleton className="h-48 w-full" /> : <div className="h-48" />;
}

/** Centred "Show more"; a failed page keeps the rows already loaded and says so. */
function MoreButton({
  q,
}: {
  q: {
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    isFetchNextPageError: boolean;
    fetchNextPage: () => unknown;
  };
}) {
  const t = useTranslations("adminFinance");
  if (!q.hasNextPage) return null;
  return (
    <div className="flex flex-col items-center gap-2">
      {q.isFetchNextPageError ? <Alert variant="error">{t("loadMoreFailed")}</Alert> : null}
      <Button
        variant="outline"
        loading={q.isFetchingNextPage}
        onClick={() => void q.fetchNextPage()}
      >
        {t("loadMore")}
      </Button>
    </div>
  );
}

/** Forbidden (no retry) or a named load error with a retry. */
function TabError({
  error,
  title,
  onRetry,
}: {
  error: unknown;
  title: string;
  onRetry: () => void;
}) {
  return <DeskQueryError error={error} title={title} onRetry={onRetry} />;
}

const METHODS = ["neft", "imps", "rtgs"];
const REMIT_METHODS = ["upi", "neft", "imps", "rtgs", "cash"];

function useMethodOptions(list: string[]) {
  const fmt = useFinanceFormat();
  return list.map((m) => ({ value: m, label: fmt.method(m) }));
}

/** The shops the finance desk already shows, for the shop picker of a person without `sellers.view`. */
function useKnownShops(): Shop[] {
  const access = useFinanceAccess();
  const settle = access.has("settlement.prepare") || access.has("settlement.approve");
  const deposits = access.has("deposits.manage") || access.has("deposits.refund.approve");
  const cod = useCodAccounts(access.ready && settle);
  const dep = useDepositQueue(access.ready && deposits);
  const queue = useQueue("pending", access.ready && settle);
  const rows: { seller_id: string; seller_name: string | null }[] = [
    ...(queue.data?.pages.flatMap((p) => p.items) ?? []),
    ...(cod.data?.sellers ?? []),
    ...(cod.data?.unreconciled ?? []),
    ...(dep.data?.sellers ?? []),
    ...(dep.data?.pending ?? []),
  ];
  const seen = new Map<string, Shop>();
  for (const r of rows) {
    if (r.seller_name && !seen.has(r.seller_id))
      seen.set(r.seller_id, { id: r.seller_id, name: r.seller_name });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------------------
// Settlements

const STATUSES = [
  "pending",
  "approved",
  "processing",
  "completed",
  "failed",
  "rejected",
  "cancelled",
] as const;

// Settlement requests have no machine of their own in the shared status map yet, so each status borrows the entry with
// the right tone and icon: waiting is amber, approved and processing are blue, paid is green, failed and rejected red.
const SETTLEMENT_CHIP: Record<string, [Machine, string]> = {
  pending: ["commission_rate_request", "pending"],
  approved: ["settlement_run", "previewed"],
  processing: ["settlement_run", "executing"],
  completed: ["settlement_run", "completed"],
  failed: ["settlement_run", "failed"],
  rejected: ["commission_rate_request", "rejected"],
  cancelled: ["commission_rate_request", "withdrawn"],
};

function SettlementChip({ status }: { status: string }) {
  const t = useTranslations("adminFinance");
  const [machine, s] = SETTLEMENT_CHIP[status] ?? ["settlement_run", status];
  return (
    <StatusChip
      machine={machine}
      status={s}
      label={t.has(`status.${status}` as never) ? t(`status.${status}` as never) : undefined}
      fallbackLabel={humaniseCode(status)}
    />
  );
}

function SettlementActions({
  item,
  canApprove,
  canPrepare,
}: {
  item: QueueItem;
  canApprove: boolean;
  canPrepare: boolean;
}) {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const shop = item.seller_name ?? t("unnamedShop");
  const [payoutOpen, setPayoutOpen] = useState(false);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const decide = useFinanceAction(api.decideSettlement, (v) =>
    v.decision === "approve" ? "finance.settlementApproved" : "finance.settlementRejected",
  );
  const start = useFinanceAction(api.startSettlement, "finance.settlementStarted");
  const fail = useFinanceAction(
    (a: { id: string; reason: string }) => api.failSettlement(a.id, a.reason),
    "finance.settlementFailed",
  );
  const payout = useFinanceAction(api.recordPayout, "finance.payoutRecorded");
  const flashOn = useFlashEnabled();
  const flash = useFinanceAction(api.flashSettle, "finance.flashPaid");
  const methods = useMethodOptions(METHODS);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(mapFinanceError(e));
    }
  };
  const s = item.status;
  const open = s === "approved" || s === "processing";
  const anything =
    (s === "pending" && canApprove) ||
    (canPrepare && open) ||
    (flashOn.data === true && (s === "pending" || open));
  if (!anything) return null;
  return (
    <div className="space-y-3">
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        {s === "pending" && canApprove ? (
          <>
            <Button
              variant="outline"
              loading={decide.isPending}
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
            <ReasonDialog
              trigger={t("settlements.reject")}
              title={t("settlements.rejectTitle", { shop, amount: fmt.money(item.amount_paise) })}
              confirmLabel={t("settlements.rejectConfirm")}
              onConfirm={(reason) =>
                decide.mutateAsync({
                  id: item.id,
                  decision: "reject",
                  reason,
                  version: item.version,
                })
              }
            />
          </>
        ) : null}
        {s === "approved" && canPrepare ? (
          <Button
            variant="outline"
            loading={start.isPending}
            onClick={() => void run(() => start.mutateAsync(item.id))}
          >
            {t("settlements.start")}
          </Button>
        ) : null}
        {open && canPrepare ? (
          <>
            <Button
              variant="outline"
              aria-expanded={payoutOpen}
              onClick={() => setPayoutOpen(!payoutOpen)}
            >
              {t("settlements.recordPayout")}
            </Button>
            <ReasonDialog
              trigger={t("settlements.markFailed")}
              title={t("settlements.failTitle", { shop, amount: fmt.money(item.amount_paise) })}
              confirmLabel={t("settlements.failConfirm")}
              onConfirm={(reason) => fail.mutateAsync({ id: item.id, reason })}
            />
          </>
        ) : null}
        {flashOn.data === true && (s === "pending" || open) ? (
          <Button
            variant="outline"
            loading={flash.isPending}
            title={t("settlements.flashHint")}
            onClick={() => void run(() => flash.mutateAsync(item.id))}
          >
            {t("settlements.flash")}
          </Button>
        ) : null}
      </div>
      {payoutOpen && open && canPrepare ? (
        <MiniForm
          title={t("settlements.payoutTitle", { shop, amount: fmt.money(item.amount_paise) })}
          fields={[
            { name: "method", label: t("settlements.method"), kind: "select", options: methods },
            { name: "utr", label: t("settlements.utr"), missing: t("form.enterReference") },
            { name: "date", label: t("settlements.date"), kind: "date" },
            {
              name: "proof",
              label: t("settlements.proof"),
              hint: t("settlements.proofHint"),
              kind: "file",
              optional: true,
              accept: "application/pdf,image/png,image/jpeg,image/webp",
            },
          ]}
          submit={t("settlements.recordPayout")}
          onCancel={() => setPayoutOpen(false)}
          onSubmit={async (v, f) => {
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
            setPayoutOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function ProofLink({ path }: { path: string }) {
  const t = useTranslations("adminFinance");
  const [error, setError] = useState(false);
  return (
    <div className="space-y-1">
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
  const fmt = useFinanceFormat();
  const access = useFinanceAccess();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("pending");
  const q = useQueue(status);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="space-y-4">
      <FilterPills
        label={t("settlements.filter")}
        options={STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }))}
        value={status}
        onValueChange={setStatus}
      />
      {q.isError && !q.data ? (
        <TabError
          error={q.error}
          title={t("loadFailed.settlements")}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <Pending pending={q.isPending}>
          {items.length === 0 ? (
            <EmptyState
              title={t("settlements.empty", { status: t(`status.${status}`) })}
              secondaryAction={
                status !== "pending" ? (
                  <Button variant="outline" onClick={() => setStatus("pending")}>
                    {t("settlements.showPending")}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="space-y-3">
              {items.map((i) => (
                <li key={i.id}>
                  <Card className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <p className="font-semibold">{i.seller_name ?? t("unnamedShop")}</p>
                        <p className="text-sm text-muted-foreground">
                          {t("settlements.requestedAt", { when: fmt.when(i.requested_at) })}
                        </p>
                      </div>
                      <div className="space-y-1 text-right">
                        <p className="text-lg font-semibold tabular-nums">
                          {fmt.money(i.amount_paise)}
                        </p>
                        <SettlementChip status={i.status} />
                      </div>
                    </div>
                    {i.bank ? (
                      <p className="text-sm">
                        {t("settlements.bank", {
                          holder: i.bank.holder,
                          ifsc: i.bank.ifsc,
                          account: fmt.account(i.bank.last4),
                        })}
                      </p>
                    ) : null}
                    <p className="text-sm text-muted-foreground">
                      {t("settlements.payable", { amount: fmt.money(i.payable_paise) })}
                    </p>
                    {i.payout ? (
                      <p className="text-sm">
                        {t("settlements.paid", {
                          method: fmt.method(i.payout.method),
                          utr: i.payout.utr,
                          date: fmt.day(i.payout.transfer_date),
                        })}
                      </p>
                    ) : null}
                    {i.payout?.proof_path ? <ProofLink path={i.payout.proof_path} /> : null}
                    {i.bank_change_pending ? (
                      <Alert variant="error">{t("settlements.bankChangePending")}</Alert>
                    ) : null}
                    {i.decision_reason ? (
                      <p className="text-sm text-muted-foreground">
                        {t("settlements.decisionReason", { reason: i.decision_reason })}
                      </p>
                    ) : null}
                    <SettlementActions
                      item={i}
                      canApprove={access.has("settlement.approve")}
                      canPrepare={access.has("settlement.prepare")}
                    />
                  </Card>
                </li>
              ))}
            </ul>
          )}
          <MoreButton q={q} />
        </Pending>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
// COD

function Cod() {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const q = useCodAccounts();
  const remit = useFinanceAction(api.recordRemittance, "finance.remittanceRecorded");
  const reconcile = useFinanceAction(api.reconcileRemittance, "finance.remittanceReconciled");
  const net = useFinanceAction(
    (a: { sellerId: string; key: string }) => api.netReceivable(a.sellerId, a.key),
    "finance.netted",
  );
  const methods = useMethodOptions(REMIT_METHODS);
  const [open, setOpen] = useState<string | null>(null);
  const [formId] = useState(() => crypto.randomUUID());
  if (q.isError) {
    return (
      <TabError error={q.error} title={t("loadFailed.cod")} onRetry={() => void q.refetch()} />
    );
  }
  return (
    <Pending pending={q.isPending}>
      {q.data ? (
        <div className="space-y-6">
          <section aria-labelledby="cod-owing" className="space-y-3">
            <h2 id="cod-owing" className="text-base font-semibold">
              {t("cod.owing")}
            </h2>
            {q.data.sellers.length === 0 ? (
              <EmptyState title={t("cod.none")} />
            ) : (
              q.data.sellers.map((s) => {
                const shop = s.seller_name ?? t("unnamedShop");
                const formOpen = open === `remit:${s.seller_id}`;
                return (
                  <Card key={s.seller_id} className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold">{shop}</p>
                        <p className="text-sm text-muted-foreground">
                          {t("cod.row", {
                            count: s.open_receivables,
                            since: fmt.day(s.oldest_since),
                            payable: fmt.money(s.payable_paise),
                          })}
                        </p>
                      </div>
                      <p className="text-lg font-semibold tabular-nums">
                        {fmt.money(s.outstanding_paise)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        aria-expanded={formOpen}
                        onClick={() => setOpen(formOpen ? null : `remit:${s.seller_id}`)}
                      >
                        {t("cod.record")}
                      </Button>
                      <ConfirmAct
                        trigger={t("cod.net")}
                        title={t("cod.netTitle", { shop })}
                        confirmLabel={t("cod.netConfirm")}
                        onConfirm={() =>
                          net.mutateAsync({
                            sellerId: s.seller_id,
                            key: `${formId}-net-${s.seller_id}-${s.outstanding_paise}`,
                          })
                        }
                      />
                    </div>
                    {formOpen ? (
                      <MiniForm
                        title={t("cod.recordTitle", { shop })}
                        fields={[
                          { name: "amount", label: t("cod.amount"), kind: "money" },
                          {
                            name: "method",
                            label: t("cod.method"),
                            kind: "select",
                            options: methods,
                          },
                          {
                            name: "reference",
                            label: t("cod.reference"),
                            missing: t("form.enterReference"),
                          },
                          { name: "date", label: t("cod.date"), kind: "date" },
                          { name: "note", label: t("cod.note"), optional: true },
                        ]}
                        submit={t("cod.record")}
                        onCancel={() => setOpen(null)}
                        onSubmit={async (v) => {
                          const paise = paiseOf(v.amount);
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
                );
              })
            )}
          </section>
          <section aria-labelledby="cod-reconcile" className="space-y-3">
            <h2 id="cod-reconcile" className="text-base font-semibold">
              {t("cod.toReconcile")}
            </h2>
            {q.data.unreconciled.length === 0 ? (
              <EmptyState title={t("cod.nothingToReconcile")} />
            ) : (
              q.data.unreconciled.map((m) => {
                const shop = m.seller_name ?? t("unnamedShop");
                const formOpen = open === `rec:${m.id}`;
                return (
                  <Card key={m.id} className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold">{shop}</p>
                        <p className="text-sm text-muted-foreground">
                          {t("cod.payment", {
                            method: fmt.method(m.method),
                            reference: m.reference,
                            date: fmt.day(m.received_on),
                          })}
                        </p>
                        {m.reconcile_note ? <p className="text-sm">{m.reconcile_note}</p> : null}
                      </div>
                      <div className="text-right">
                        <p className="font-semibold tabular-nums">{fmt.money(m.amount_paise)}</p>
                        <p className="text-sm">
                          {t.has(`cod.state.${m.status}` as never)
                            ? t(`cod.state.${m.status}` as never)
                            : humaniseCode(m.status)}
                        </p>
                      </div>
                    </div>
                    {m.status === "recorded" ? (
                      m.recorded_by_me ? (
                        <p className="text-sm text-muted-foreground">{t("cod.ownRecord")}</p>
                      ) : formOpen ? (
                        <MiniForm
                          title={t("cod.reconcileTitle", {
                            shop,
                            amount: fmt.money(m.amount_paise),
                          })}
                          fields={[
                            {
                              name: "confirmed",
                              label: t("cod.confirmed"),
                              kind: "money",
                              initial: String(m.amount_paise),
                            },
                            { name: "note", label: t("cod.differenceNote"), optional: true },
                          ]}
                          submit={t("cod.reconcile")}
                          onCancel={() => setOpen(null)}
                          onSubmit={async (v) => {
                            await reconcile.mutateAsync({
                              id: m.id,
                              confirmedPaise: paiseOf(v.confirmed),
                              note: v.note!.trim() || null,
                            });
                            setOpen(null);
                          }}
                        />
                      ) : (
                        <Button variant="outline" onClick={() => setOpen(`rec:${m.id}`)}>
                          {t("cod.reconcile")}
                        </Button>
                      )
                    ) : null}
                  </Card>
                );
              })
            )}
          </section>
        </div>
      ) : null}
    </Pending>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Deposits

type DepositAct = "required" | "received" | "deduct";

/** The three deposit acts for one shop, each opening the one form of the tab, titled with the shop's name. */
function DepositTools({
  shop,
  open,
  onOpen,
  formId,
}: {
  shop: Shop;
  open: DepositAct | null;
  onOpen: (act: DepositAct | null) => void;
  formId: string;
}) {
  const t = useTranslations("adminFinance");
  const setReq = useFinanceAction(api.setRequirement, "finance.requirementSet");
  const receive = useFinanceAction(api.recordDeposit, "finance.depositRecorded");
  const forfeit = useFinanceAction(api.proposeForfeit, "finance.forfeitProposed");
  const methods = useMethodOptions(REMIT_METHODS);
  const reason: FieldDef = {
    name: "reason",
    label: t("deposits.reasonLabel"),
    kind: "textarea",
    minLength: 3,
    missing: t("form.enterReason"),
  };
  const toggle = (act: DepositAct) => onOpen(open === act ? null : act);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(["required", "received", "deduct"] as const).map((act) => (
          <Button
            key={act}
            variant="outline"
            aria-expanded={open === act}
            onClick={() => toggle(act)}
          >
            {t(`deposits.act.${act}`)}
          </Button>
        ))}
      </div>
      {open === "required" ? (
        <MiniForm
          key={`required-${shop.id}`}
          title={t("deposits.setRequiredTitle", { shop: shop.name })}
          fields={[{ name: "amount", label: t("deposits.requiredAmount"), kind: "money" }, reason]}
          submit={t("deposits.setRequired")}
          onCancel={() => onOpen(null)}
          onSubmit={async (v) => {
            await setReq.mutateAsync({
              sellerId: shop.id,
              requiredPaise: paiseOf(v.amount),
              reason: v.reason!.trim(),
            });
            onOpen(null);
          }}
        />
      ) : null}
      {open === "received" ? (
        <MiniForm
          key={`received-${shop.id}`}
          title={t("deposits.receivedTitle", { shop: shop.name })}
          fields={[
            { name: "amount", label: t("deposits.receivedAmount"), kind: "money" },
            { name: "method", label: t("deposits.method"), kind: "select", options: methods },
            {
              name: "reference",
              label: t("deposits.reference"),
              missing: t("form.enterReference"),
            },
            { name: "date", label: t("deposits.receivedOn"), kind: "date" },
          ]}
          submit={t("deposits.recordReceived")}
          onCancel={() => onOpen(null)}
          onSubmit={async (v) => {
            const paise = paiseOf(v.amount);
            await receive.mutateAsync({
              sellerId: shop.id,
              amountPaise: paise,
              method: v.method!,
              reference: v.reference!.trim(),
              receivedOn: v.date!.trim(),
              note: null,
              key: `${formId}-dep-${hashOf([shop.id, paise, v.reference])}`,
            });
            onOpen(null);
          }}
        />
      ) : null}
      {open === "deduct" ? (
        <MiniForm
          key={`deduct-${shop.id}`}
          title={t("deposits.deductTitle", { shop: shop.name })}
          fields={[{ name: "amount", label: t("deposits.deductAmount"), kind: "money" }, reason]}
          submit={t("deposits.proposeDeduction")}
          onCancel={() => onOpen(null)}
          onSubmit={async (v) => {
            await forfeit.mutateAsync({
              sellerId: shop.id,
              amountPaise: paiseOf(v.amount),
              reason: v.reason!.trim(),
            });
            onOpen(null);
          }}
        />
      ) : null}
    </div>
  );
}

function Deposits() {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const access = useFinanceAccess();
  const canDecide = access.has("deposits.refund.approve");
  const canManage = access.has("deposits.manage");
  const q = useDepositQueue();
  const known = useKnownShops();
  const decide = useFinanceAction(api.decideDeposit, (v) =>
    v.decision === "approve" ? "finance.depositApproved" : "finance.depositRejected",
  );
  const [formId] = useState(() => crypto.randomUUID());
  const [refundOpen, setRefundOpen] = useState<string | null>(null);
  // One deposit form open at a time on the whole tab: which shop, which act.
  const [tool, setTool] = useState<{ sellerId: string; act: DepositAct } | null>(null);
  const [other, setOther] = useState<Shop | null>(null);
  const [otherOpen, setOtherOpen] = useState(false);
  if (q.isError) {
    return (
      <TabError error={q.error} title={t("loadFailed.deposits")} onRetry={() => void q.refetch()} />
    );
  }
  const toolFor = (shop: Shop) => (
    <DepositTools
      shop={shop}
      formId={formId}
      open={tool?.sellerId === shop.id ? tool.act : null}
      onOpen={(act) => setTool(act ? { sellerId: shop.id, act } : null)}
    />
  );
  return (
    <Pending pending={q.isPending}>
      {q.data ? (
        <div className="space-y-6">
          <section aria-labelledby="dep-pending" className="space-y-3">
            <h2 id="dep-pending" className="text-base font-semibold">
              {t("deposits.pending")}
            </h2>
            {q.data.pending.length === 0 ? (
              <EmptyState title={t("deposits.nonePending")} />
            ) : (
              q.data.pending.map((r) => {
                const shop = r.seller_name ?? t("unnamedShop");
                const kind = t.has(`deposits.kind.${r.kind}` as never)
                  ? t(`deposits.kind.${r.kind}` as never)
                  : humaniseCode(r.kind);
                return (
                  <Card key={r.id} className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold">{shop}</p>
                        <p className="text-sm">
                          {kind}: {r.reason}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {t("deposits.asked", { when: fmt.when(r.created_at) })}
                        </p>
                      </div>
                      <p className="font-semibold tabular-nums">{fmt.money(r.amount_paise)}</p>
                    </div>
                    {r.proposed_by_me ? (
                      <p className="text-sm text-muted-foreground">{t("deposits.ownProposal")}</p>
                    ) : canDecide ? (
                      <div className="flex flex-wrap gap-2">
                        {r.kind === "refund" ? (
                          <Button
                            variant="outline"
                            aria-expanded={refundOpen === r.id}
                            onClick={() => setRefundOpen(refundOpen === r.id ? null : r.id)}
                          >
                            {t("deposits.approve")}
                          </Button>
                        ) : (
                          <ConfirmAct
                            trigger={t("deposits.approve")}
                            title={t("deposits.approveTitle", {
                              shop,
                              amount: fmt.money(r.amount_paise),
                            })}
                            confirmLabel={t("deposits.approveConfirm")}
                            onConfirm={() =>
                              decide.mutateAsync({
                                id: r.id,
                                decision: "approve",
                                note: null,
                                utr: null,
                                date: null,
                              })
                            }
                          />
                        )}
                        <ConfirmAct
                          trigger={t("deposits.reject")}
                          title={t("deposits.rejectTitle", {
                            shop,
                            amount: fmt.money(r.amount_paise),
                          })}
                          confirmLabel={t("deposits.rejectConfirm")}
                          destructive
                          onConfirm={() =>
                            decide.mutateAsync({
                              id: r.id,
                              decision: "reject",
                              note: t("deposits.rejectedNote"),
                              utr: null,
                              date: null,
                            })
                          }
                        />
                      </div>
                    ) : null}
                    {refundOpen === r.id ? (
                      <MiniForm
                        title={t("deposits.refundTitle", {
                          shop,
                          amount: fmt.money(r.amount_paise),
                        })}
                        fields={[
                          {
                            name: "utr",
                            label: t("deposits.utr"),
                            missing: t("form.enterReference"),
                          },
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
                );
              })
            )}
          </section>

          <section aria-labelledby="dep-sellers" className="space-y-3">
            <h2 id="dep-sellers" className="text-base font-semibold">
              {t("deposits.sellers")}
            </h2>
            {q.data.sellers.length === 0 ? (
              <EmptyState title={t("deposits.noSellers")} />
            ) : (
              <ul className="space-y-3">
                {q.data.sellers.map((s) => {
                  const shop = { id: s.seller_id, name: s.seller_name ?? t("unnamedShop") };
                  return (
                    <li key={s.seller_id}>
                      <Card className="space-y-3 p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <p className="font-semibold">{shop.name}</p>
                          <p className="text-sm tabular-nums">
                            {t("deposits.row", {
                              balance: fmt.money(s.balance_paise),
                              required:
                                s.required_paise === null
                                  ? t("deposits.notSet")
                                  : fmt.money(s.required_paise),
                            })}
                          </p>
                        </div>
                        {canManage ? toolFor(shop) : null}
                        <DepositDetail shop={shop} />
                      </Card>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {canManage ? (
            <section aria-labelledby="dep-other" className="space-y-3">
              <h2 id="dep-other" className="text-base font-semibold">
                {t("deposits.otherShopTitle")}
              </h2>
              {otherOpen ? (
                <Card className="space-y-4 p-4">
                  <ShopPicker
                    label={t("deposits.shop")}
                    required
                    value={other}
                    onChange={(s) => {
                      setOther(s);
                      setTool(null);
                    }}
                    known={known}
                  />
                  {other ? toolFor(other) : null}
                  {other ? <DepositDetail key={other.id} shop={other} /> : null}
                </Card>
              ) : (
                <Button variant="outline" onClick={() => setOtherOpen(true)}>
                  {t("deposits.otherShop")}
                </Button>
              )}
            </section>
          ) : null}
        </div>
      ) : null}
    </Pending>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Bank accounts

function Banks() {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const access = useFinanceAccess();
  const canPrepare = access.has("settlement.prepare");
  const known = useKnownShops();
  const [shop, setShop] = useState<Shop | null>(null);
  const q = useSellerFinance(shop?.id ?? null);
  const data = q.data;
  const pendingBank = data?.bank_pending ?? null;
  const verify = useFinanceAction(api.verifyBank, "finance.bankVerified");
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const bankLine = (b: { holder: string; ifsc: string; last4: string }) =>
    t("banks.accountLine", { holder: b.holder, ifsc: b.ifsc, account: fmt.account(b.last4) });
  return (
    <div className="space-y-4">
      <div className="max-w-xl">
        <ShopPicker
          label={t("banks.shop")}
          value={shop}
          onChange={(s) => {
            setShop(s);
            setError(null);
          }}
          known={known}
        />
      </div>
      {shop && q.isError ? (
        <TabError
          error={q.error}
          title={t("loadFailed.seller", { shop: shop.name })}
          onRetry={() => void q.refetch()}
        />
      ) : null}
      {shop && q.isPending ? <Skeleton className="h-40 w-full" /> : null}
      {shop && data ? (
        <Card className="space-y-4 p-4">
          <h2 className="text-base font-semibold">{shop.name}</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">{t("banks.payable")}</dt>
            <dd className="tabular-nums">{fmt.money(data.payable_paise)}</dd>
            <dt className="text-muted-foreground">{t("banks.receivable")}</dt>
            <dd className="tabular-nums">{fmt.money(data.receivable_paise)}</dd>
            <dt className="text-muted-foreground">{t("banks.available")}</dt>
            <dd className="tabular-nums">{fmt.money(data.available_paise)}</dd>
            <dt className="text-muted-foreground">{t("banks.verified")}</dt>
            <dd>{data.bank ? bankLine(data.bank) : t("banks.none")}</dd>
          </dl>
          {pendingBank ? (
            <div className="space-y-3 border-t border-border pt-3">
              <p className="text-sm">{t("banks.pending", { account: bankLine(pendingBank) })}</p>
              <p className="text-sm text-muted-foreground">{t("banks.checkNote")}</p>
              {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
              {canPrepare ? (
                <div className="flex flex-wrap justify-end gap-2">
                  <ReasonDialog
                    trigger={t("banks.reject")}
                    title={t("banks.rejectTitle", { shop: shop.name })}
                    confirmLabel={t("banks.reject")}
                    onConfirm={(reason) =>
                      verify.mutateAsync({
                        bankId: pendingBank.id,
                        decision: "reject",
                        reason,
                      })
                    }
                  />
                  <Button
                    loading={verify.isPending}
                    onClick={() => {
                      setError(null);
                      verify
                        .mutateAsync({
                          bankId: pendingBank.id,
                          decision: "verify",
                          reason: null,
                        })
                        .catch((e: unknown) => setError(mapFinanceError(e)));
                    }}
                  >
                    {t("banks.verify")}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
          <PayoutModeSection shop={shop} data={data} />
        </Card>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Audit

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

type AuditFilters = {
  sellerId: string | null;
  from: string | null;
  to: string | null;
  action: string | null;
};
const NO_FILTERS: AuditFilters = { sellerId: null, from: null, to: null, action: null };

/** Read-only history of every money action. Filter by shop, date and action. The newest 30 days load first. */
function AuditPanel() {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const known = useKnownShops();
  const [shop, setShop] = useState<Shop | null>(null);
  const [draft, setDraft] = useState({ from: "", to: "", action: "" });
  const [filters, setFilters] = useState<AuditFilters>(NO_FILTERS);
  const [rangeError, setRangeError] = useState(false);
  const q = useAudit(filters);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const actionLabel = (a: string) =>
    t.has(`audit.actions.${a.replace(/\./g, "_")}` as never)
      ? t(`audit.actions.${a.replace(/\./g, "_")}` as never)
      : humaniseCode(a.replace(/\./g, "_"));
  const statusLabel = (s: string) =>
    t.has(`status.${s}` as never) ? t(`status.${s}` as never) : humaniseCode(s);
  const filtered =
    filters.sellerId !== null ||
    filters.from !== null ||
    filters.to !== null ||
    filters.action !== null;
  const apply = (e: FormEvent) => {
    e.preventDefault();
    const bad = draft.from !== "" && draft.to !== "" && draft.to < draft.from;
    setRangeError(bad);
    if (bad) return;
    setFilters({
      sellerId: shop?.id ?? null,
      from: draft.from || null,
      to: draft.to || null,
      action: draft.action || null,
    });
  };
  const clear = () => {
    setShop(null);
    setDraft({ from: "", to: "", action: "" });
    setRangeError(false);
    setFilters(NO_FILTERS);
  };
  return (
    <div className="space-y-4">
      <form
        onSubmit={apply}
        noValidate
        aria-label={t("audit.filtersLabel")}
        className="space-y-4 rounded-md border border-border p-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <ShopPicker label={t("audit.seller")} value={shop} onChange={setShop} known={known} />
          <Field label={t("audit.action")}>
            {(c) => (
              <Select
                {...c}
                value={draft.action}
                onChange={(e) => setDraft((d) => ({ ...d, action: e.target.value }))}
              >
                <option value="">{t("audit.anyAction")}</option>
                {AUDIT_ACTIONS.map((a) => (
                  <option key={a} value={a}>
                    {actionLabel(a)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("audit.from")}>
            {(c) => (
              <Input
                {...c}
                type="date"
                value={draft.from}
                onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
              />
            )}
          </Field>
          <Field label={t("audit.to")} error={rangeError ? t("audit.badRange") : undefined}>
            {(c) => (
              <Input
                {...c}
                type="date"
                value={draft.to}
                onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
              />
            )}
          </Field>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {filtered ? (
            <Button type="button" variant="outline" onClick={clear}>
              {t("audit.clear")}
            </Button>
          ) : null}
          <Button type="submit">{t("audit.apply")}</Button>
        </div>
      </form>
      <p className="text-sm text-muted-foreground">{t("audit.note")}</p>
      {q.isError && !q.data ? (
        <TabError error={q.error} title={t("loadFailed.audit")} onRetry={() => void q.refetch()} />
      ) : (
        <Pending pending={q.isPending}>
          {items.length === 0 ? (
            <EmptyState
              title={filtered ? t("audit.emptyFiltered") : t("audit.empty")}
              secondaryAction={
                filtered ? (
                  <Button variant="outline" onClick={clear}>
                    {t("audit.clear")}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="space-y-2">
              {items.map((r) => {
                const amount = r.detail.amount_paise;
                const parts = [
                  r.seller_name ?? (r.seller_id ? t("unnamedShop") : t("audit.noSeller")),
                  typeof amount === "number" ? fmt.money(amount) : null,
                  typeof r.detail.utr === "string" ? t("audit.utr", { utr: r.detail.utr }) : null,
                  typeof r.detail.reference === "string" ? r.detail.reference : null,
                  typeof r.detail.status === "string" ? statusLabel(r.detail.status) : null,
                ].filter(Boolean);
                return (
                  <li key={r.id}>
                    <Card className="space-y-1 p-3">
                      <p className="font-medium">{actionLabel(r.action)}</p>
                      <p className="text-sm text-muted-foreground">{parts.join(" · ")}</p>
                      {r.reason ? <p className="text-sm">{r.reason}</p> : null}
                      <p className="text-sm text-muted-foreground">
                        {fmt.when(r.at)} ·{" "}
                        {r.actor
                          ? t("audit.by", { role: fmt.role(r.actor_role), ref: r.actor })
                          : fmt.role(r.actor_role)}
                      </p>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
          <MoreButton q={q} />
        </Pending>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Refunds

const REFUND_REASONS = [
  "cancel",
  "return",
  "rto",
  "late_capture",
  "duplicate",
  "goodwill",
  "claim",
];

/** Refunds the payment partner could not finish: waiting for balance, or to be done by hand. One person records the partner's reference, a different person confirms. */
function RefundRow({ r }: { r: ManualRefund }) {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const record = useFinanceAction(api.recordManualRefund, "finance.refundRecorded");
  const confirm = useFinanceAction(api.confirmManualRefund, "finance.refundConfirmed");
  const release = useFinanceAction(api.releaseRefundFloat, "finance.refundReleased");
  const [open, setOpen] = useState(false);
  const reasonKey = REFUND_REASONS.includes(r.reason) ? r.reason : "other";
  return (
    <Card className="space-y-3 p-4">
      <p className="font-medium">
        {r.state === "manual" ? t("refunds.stateManual") : t("refunds.stateFloat")}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">{t("refunds.amount")}</dt>
        <dd className="tabular-nums">{fmt.money(r.amount_paise)}</dd>
        <dt className="text-muted-foreground">{t("refunds.reason")}</dt>
        <dd>{t(`refunds.reasons.${reasonKey}` as never)}</dd>
        <dt className="text-muted-foreground">{t("refunds.order")}</dt>
        <dd>{r.order_no ?? "-"}</dd>
        <dt className="text-muted-foreground">{t("refunds.payment")}</dt>
        <dd className="break-all">{r.provider_payment_id ?? "-"}</dd>
        <dt className="text-muted-foreground">{t("refunds.since")}</dt>
        <dd>{fmt.when(r.since)}</dd>
        {r.code ? (
          <>
            <dt className="text-muted-foreground">{t("refunds.code")}</dt>
            <dd>{humaniseCode(r.code)}</dd>
          </>
        ) : null}
        {r.reference ? (
          <>
            <dt className="text-muted-foreground">{t("refunds.reference")}</dt>
            <dd className="break-all">{r.reference}</dd>
          </>
        ) : null}
      </dl>
      {r.state === "awaiting_float" ? (
        open ? (
          <MiniForm
            title={t("refunds.releaseTitle")}
            fields={[
              {
                name: "reason",
                label: t("refunds.releaseReason"),
                kind: "textarea",
                minLength: 3,
                missing: t("form.enterReason"),
              },
            ]}
            submit={t("refunds.release")}
            onCancel={() => setOpen(false)}
            onSubmit={async (v) => {
              await release.mutateAsync({ id: r.id, reason: v.reason!.trim() });
              setOpen(false);
            }}
          />
        ) : (
          <Button variant="outline" onClick={() => setOpen(true)}>
            {t("refunds.release")}
          </Button>
        )
      ) : r.reference === null ? (
        open ? (
          <MiniForm
            title={t("refunds.recordTitle")}
            fields={[
              {
                name: "reference",
                label: t("refunds.referenceLabel"),
                missing: t("form.enterReference"),
              },
              { name: "note", label: t("refunds.noteLabel"), optional: true },
            ]}
            submit={t("refunds.record")}
            onCancel={() => setOpen(false)}
            onSubmit={async (v) => {
              await record.mutateAsync({
                id: r.id,
                reference: v.reference!.trim(),
                note: v.note!.trim() === "" ? null : v.note!.trim(),
              });
              setOpen(false);
            }}
          />
        ) : (
          <Button variant="outline" onClick={() => setOpen(true)}>
            {t("refunds.recordTrigger")}
          </Button>
        )
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {r.recorded_by_me ? t("refunds.recordedBy") : t("refunds.recordedByOther")}
            {" · "}
            {t("refunds.confirmNote")}
          </p>
          <ConfirmAct
            trigger={t("refunds.confirm")}
            title={t("refunds.confirmTitle", { amount: fmt.money(r.amount_paise) })}
            confirmLabel={t("refunds.confirmConfirm")}
            onConfirm={() => confirm.mutateAsync(r.id)}
          />
        </div>
      )}
    </Card>
  );
}

function Refunds() {
  const t = useTranslations("adminFinance");
  const q = useManualRefunds();
  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">{t("refunds.intro")}</p>
      {q.isError ? (
        <TabError
          error={q.error}
          title={t("loadFailed.refunds")}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <Pending pending={q.isPending}>
          {q.data && q.data.items.length === 0 ? (
            <EmptyState title={t("refunds.empty")} />
          ) : (
            <div className="space-y-3">
              {(q.data?.items ?? []).map((r) => (
                <RefundRow key={r.id} r={r} />
              ))}
            </div>
          )}
        </Pending>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Alerts, held money and transfers

function DisputeLine({
  d,
  hours,
}: {
  d: PaymentsAlerts["disputes"][number] | PaymentsOverview["disputes"][number];
  hours?: number;
}) {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const near = "near" in d ? d.near : false;
  const overdue = "overdue" in d ? d.overdue : false;
  const status = t.has(`disputes.status.${d.status}` as never)
    ? t(`disputes.status.${d.status}` as never)
    : humaniseCode(d.status);
  return (
    <Card className="space-y-2 p-3 text-sm">
      <p className="font-medium">
        {status} · <span className="tabular-nums">{fmt.money(d.amount_paise)}</span>
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">{t("refunds.order")}</dt>
        <dd>{d.order_no ?? "-"}</dd>
        <dt className="text-muted-foreground">{t("disputes.id")}</dt>
        <dd className="break-all">{d.pa_dispute_id}</dd>
        {d.phase ? (
          <>
            <dt className="text-muted-foreground">{t("disputes.phase")}</dt>
            <dd>{humaniseCode(d.phase)}</dd>
          </>
        ) : null}
        {d.respond_by ? (
          <>
            <dt className="text-muted-foreground">{t("disputes.respondBy")}</dt>
            <dd>{fmt.when(d.respond_by)}</dd>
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
  const fmt = useFinanceFormat();
  const q = usePaymentsAlerts();
  const dl = useDeadLetters().data;
  const a = q.data;
  return (
    <div className="space-y-6">
      <p className="max-w-prose text-sm text-muted-foreground">{t("alerts.intro")}</p>
      {dl && dl.count > 0 ? (
        <Alert variant="error">
          {t("alerts.deadLetters", {
            count: dl.count,
            since: dl.oldest_at ? fmt.when(dl.oldest_at) : "-",
          })}
        </Alert>
      ) : null}
      {q.isError ? (
        <TabError error={q.error} title={t("loadFailed.alerts")} onRetry={() => void q.refetch()} />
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
                    <span className="tabular-nums">{fmt.money(r.amount_paise)}</span>
                  </p>
                  <p className="text-muted-foreground">
                    {r.order_no ?? "-"} · {t("refunds.since")} {fmt.when(r.since)}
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
                    {b.seller_name ?? t("unnamedShop")} ·{" "}
                    {t(
                      (b.kind === "held_exceeds_payable"
                        ? "alerts.breakHeld"
                        : "alerts.breakReserved") as never,
                    )}
                  </p>
                  <p className="tabular-nums text-muted-foreground">
                    {t("alerts.payable")} {fmt.money(b.payable_paise)} · {t("alerts.held")}{" "}
                    {fmt.money(b.held_paise)} · {t("alerts.reserved")} {fmt.money(b.reserved_paise)}
                  </p>
                  <p className="text-muted-foreground">{fmt.when(b.detected_at)}</p>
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
                  at: a.kyc_decrypt.last_at ? fmt.when(a.kyc_decrypt.last_at) : "-",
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

/** One partner transfer: state, age, why it is not released yet, and the few actions that are legal. Every action needs a reason and leaves an audit row. */
function TransferLine({ x }: { x: TransferRow }) {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const retry = useFinanceAction(api.retryTransferRelease, "finance.transferRetried");
  const cancel = useFinanceAction(api.cancelTransfer, "finance.transferCancelled");
  const ack = useFinanceAction(api.acknowledgeTransfer, "finance.transferAcknowledged");
  const [open, setOpen] = useState<"retry" | "ack" | null>(null);
  const shop = x.seller_name ?? t("unnamedShop");
  const stateKey = TRANSFER_STATES.includes(x.state) ? x.state : "unknown";
  const attention = x.attention
    ? TRANSFER_ATTENTION.includes(x.attention)
      ? x.attention
      : "unknown_outcome"
    : null;
  const reasonField: FieldDef = {
    name: "reason",
    label: t("held.reasonLabel"),
    kind: "textarea",
    minLength: 3,
    missing: t("form.enterReason"),
  };
  const canRetry = x.can_retry && (x.attention !== null || x.release_attempts > 0);
  const canAck = attention !== null && x.state !== "unknown";
  return (
    <Card className="space-y-2 p-3 text-sm">
      <p className="font-medium tabular-nums">
        {shop} · {fmt.money(x.amount_paise - x.reversed_paise)}
        {x.kind === "restore" ? ` · ${t("held.transferRestore")}` : ""}
      </p>
      <p className="text-muted-foreground">
        {x.order_no ?? "-"} · {t(`held.transferState.${stateKey}` as never)} ·{" "}
        {t("held.age", { days: x.age_days })}
      </p>
      {x.reversed_paise > 0 ? (
        <p className="tabular-nums">
          {t("held.transferReversed", { amount: fmt.money(x.reversed_paise) })}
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
      {canRetry || canAck || x.can_cancel ? (
        <div className="flex flex-wrap gap-2">
          {canRetry ? (
            <Button
              variant="outline"
              aria-expanded={open === "retry"}
              onClick={() => setOpen(open === "retry" ? null : "retry")}
            >
              {t("held.retryRelease")}
            </Button>
          ) : null}
          {canAck ? (
            <Button
              variant="outline"
              aria-expanded={open === "ack"}
              onClick={() => setOpen(open === "ack" ? null : "ack")}
            >
              {t("held.acknowledge")}
            </Button>
          ) : null}
          {x.can_cancel ? (
            <ReasonDialog
              trigger={t("held.cancelTransfer")}
              title={t("held.cancelTitle", { shop })}
              confirmLabel={t("held.cancelConfirm")}
              cancelLabel={t("held.keepPlan")}
              reasonLabel={t("held.reasonLabel")}
              onConfirm={(reason) => cancel.mutateAsync({ id: x.id, reason })}
            />
          ) : null}
        </div>
      ) : null}
      {open === "retry" && canRetry ? (
        <MiniForm
          title={t("held.retryTitle", { shop })}
          fields={[reasonField]}
          submit={t("held.retryRelease")}
          onCancel={() => setOpen(null)}
          onSubmit={async (v) => {
            await retry.mutateAsync({ id: x.id, reason: v.reason!.trim() });
            setOpen(null);
          }}
        />
      ) : null}
      {open === "ack" && canAck ? (
        <MiniForm
          title={t("held.ackTitle", { shop })}
          fields={[reasonField]}
          submit={t("held.acknowledge")}
          onCancel={() => setOpen(null)}
          onSubmit={async (v) => {
            await ack.mutateAsync({ id: x.id, reason: v.reason!.trim() });
            setOpen(null);
          }}
        />
      ) : null}
    </Card>
  );
}

/** Held money with ages, every dispute and the partner transfers. The Reconciliation tab lists reconciliation findings. */
function HeldAndDisputes() {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const q = usePaymentsOverview();
  const o = q.data;
  return (
    <div className="space-y-6">
      <p className="max-w-prose text-sm text-muted-foreground">{t("held.intro")}</p>
      {q.isError ? (
        <TabError error={q.error} title={t("loadFailed.held")} onRetry={() => void q.refetch()} />
      ) : (
        <Pending pending={q.isPending}>
          {o ? (
            <>
              <section aria-labelledby="held-held" className="space-y-2">
                <h2 id="held-held" className="font-semibold">
                  {t("held.heldTitle")}
                </h2>
                <p className="tabular-nums">
                  {t("held.totalLine", {
                    amount: fmt.money(o.held.total_paise),
                    count: o.held.count,
                  })}
                </p>
                {o.held.items.length === 0 ? (
                  <EmptyState title={t("held.heldEmpty")} />
                ) : (
                  o.held.items.map((h) => (
                    <Card key={h.shipment_id} className="p-3 text-sm">
                      <p className="font-medium tabular-nums">
                        {h.seller_name ?? t("unnamedShop")} · {fmt.money(h.amount_paise)}
                      </p>
                      <p className="text-muted-foreground">
                        {h.order_no ?? "-"} · {humaniseCode(h.state)} ·{" "}
                        {t("held.age", { days: h.age_days })}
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
                  <p className="text-sm text-muted-foreground">{t("held.transfersOff")}</p>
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
            </>
          ) : null}
        </Pending>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------

/**
 * Admin finance desk: settlement requests and manual payouts, COD remittances and reconciliation, security deposits,
 * bank account checks, refunds and the payment partner's desks. Only the tabs the person may open are shown; a finance
 * role lands on Settlements, a person who only manages linked accounts lands on Linked accounts.
 */
export function FinanceView() {
  const t = useTranslations("adminFinance");
  const access = useFinanceAccess();
  const [chosen, setChosen] = useState<FinanceTab | null>(null);
  const alertsOn = access.ready && access.canOpen("alerts");
  const alertCount = usePaymentsAlerts(alertsOn).data?.counts.total ?? 0;
  if (!access.ready) return <Skeleton className="h-64 w-full" />;
  if (!access.landing) return <DeskForbidden />;
  const tab = chosen && access.canOpen(chosen) ? chosen : access.landing;
  return (
    <Tabs
      label={t("title")}
      tabs={access.tabs.map((k) => ({
        value: k,
        label:
          k === "alerts" && alertCount > 0
            ? t("alerts.tabWithCount", { count: alertCount })
            : t(`tabs.${k}`),
      }))}
      value={tab}
      onValueChange={setChosen}
    >
      {tab === "alerts" ? <Alerts /> : null}
      {tab === "settlements" ? <Settlements /> : null}
      {tab === "cod" ? <Cod /> : null}
      {tab === "deposits" ? <Deposits /> : null}
      {tab === "banks" ? <Banks /> : null}
      {tab === "refunds" ? <Refunds /> : null}
      {tab === "codrefunds" ? <CodRefunds /> : null}
      {tab === "held" ? <HeldAndDisputes /> : null}
      {tab === "recon" ? <Reconciliation /> : null}
      {tab === "disputes" ? <DisputeDesk /> : null}
      {tab === "linked" ? <LinkedAccounts /> : null}
      {tab === "golive" ? <GoLive /> : null}
      {tab === "audit" ? <AuditPanel /> : null}
    </Tabs>
  );
}
