import { Button, Card, EmptyState, Skeleton, StatusChip } from "@korza/ui";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { useFinanceAccess } from "./access";
import * as api from "./api";
import { ReasonDialog, useFinanceFormat } from "./form-kit";
import { useFinanceAction, useReconRuns, useSellerDeposit } from "./hooks";
import type { SellerFinance } from "./schema";
import type { Shop } from "./shop-picker";

// Class A 16 (tools/ui-audit/MISSING.md): the payout mode switch (api.admin_set_payout_mode, 0175), one shop's
// deposit history (api.admin_seller_deposit, 0074) and the full list of reconciliation runs (api.admin_recon_runs,
// 0193). Each reads or writes through an RPC that already exists; the server still checks every permission.

/**
 * How this shop is paid: by hand (staff record each transfer) or through the payment partner (held transfers). The
 * switch needs `payments.payout_mode.manage` and a reason; the server refuses it while a settlement request is open
 * (to route) or while money is held (to manual), and the dialog shows that refusal in words.
 */
export function PayoutModeSection({ shop, data }: { shop: Shop; data: SellerFinance }) {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const access = useFinanceAccess();
  const setMode = useFinanceAction(api.setPayoutMode, "finance.payoutModeSet");
  if (!data.payout_mode) return null;
  const mode = data.payout_mode;
  const next = mode === "manual" ? "route" : "manual";
  return (
    <section
      aria-labelledby={`payout-${shop.id}`}
      className="space-y-3 border-t border-border pt-3"
    >
      <h3 id={`payout-${shop.id}`} className="text-sm font-semibold">
        {t("payoutMode.heading")}
      </h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">{t("payoutMode.current")}</dt>
        <dd>{t(`payoutMode.mode.${mode}`)}</dd>
        {data.held_paise !== undefined ? (
          <>
            <dt className="text-muted-foreground">{t("payoutMode.held")}</dt>
            <dd className="tabular-nums">{fmt.money(data.held_paise)}</dd>
          </>
        ) : null}
      </dl>
      {access.has("payments.payout_mode.manage") ? (
        <div className="flex flex-wrap justify-end gap-2">
          <ReasonDialog
            trigger={t(`payoutMode.to.${next}`)}
            title={t(`payoutMode.title.${next}`, { shop: shop.name })}
            description={t(`payoutMode.note.${next}`)}
            confirmLabel={t(`payoutMode.to.${next}`)}
            destructive={false}
            onConfirm={(reason) => setMode.mutateAsync({ sellerId: shop.id, mode: next, reason })}
          />
        </div>
      ) : null}
    </section>
  );
}

const MOVEMENT_KINDS = ["received", "forfeited", "refunded"] as const;
const REQUEST_STATUSES = ["pending", "approved", "rejected"] as const;

/** One shop's deposit: the totals, every movement and every request (read only), behind a button on its card. */
export function DepositDetail({ shop, startOpen = false }: { shop: Shop; startOpen?: boolean }) {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const [open, setOpen] = useState(startOpen);
  const panel = useId();
  const q = useSellerDeposit(open ? shop.id : null);
  const movementLabel = (kind: string) =>
    (MOVEMENT_KINDS as readonly string[]).includes(kind)
      ? t(`depositDetail.movement.${kind}` as never)
      : t("depositDetail.movement.other");
  const requestLabel = (status: string) =>
    (REQUEST_STATUSES as readonly string[]).includes(status)
      ? t(`depositDetail.status.${status}` as never)
      : t("depositDetail.status.other");
  const kindLabel = (kind: string) =>
    t.has(`deposits.kind.${kind}` as never)
      ? t(`deposits.kind.${kind}` as never)
      : t("depositDetail.movement.other");
  return (
    <div className="space-y-3">
      {startOpen ? null : (
        <Button
          variant="outline"
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? t("depositDetail.hide") : t("depositDetail.show")}
        </Button>
      )}
      <div id={panel} className="space-y-3">
        {!open ? null : q.isError ? (
          <DeskQueryError
            error={q.error}
            headingLevel={3}
            title={t("depositDetail.loadFailed", { shop: shop.name })}
            onRetry={() => void q.refetch()}
          />
        ) : q.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">{t("depositDetail.balance")}</dt>
              <dd className="tabular-nums">{fmt.money(q.data.balance_paise)}</dd>
              <dt className="text-muted-foreground">{t("depositDetail.required")}</dt>
              <dd className="tabular-nums">
                {q.data.required_paise === null
                  ? t("deposits.notSet")
                  : fmt.money(q.data.required_paise)}
              </dd>
              <dt className="text-muted-foreground">{t("depositDetail.outstanding")}</dt>
              <dd className="tabular-nums">{fmt.money(q.data.outstanding_paise)}</dd>
              <dt className="text-muted-foreground">{t("depositDetail.refundable")}</dt>
              <dd className="tabular-nums">{fmt.money(q.data.refundable_paise)}</dd>
            </dl>
            <h3 className="text-sm font-semibold">{t("depositDetail.movements")}</h3>
            {q.data.movements.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("depositDetail.noMovements")}</p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border text-sm">
                {q.data.movements.map((m) => (
                  <li
                    key={m.id}
                    className="flex flex-wrap items-baseline justify-between gap-2 p-3"
                  >
                    <span className="min-w-0">
                      <span className="font-medium">{movementLabel(m.kind)}</span>
                      {m.method ? ` · ${fmt.method(m.method)}` : ""}
                      {m.reference ? ` · ${m.reference}` : ""}
                      {m.reason ? (
                        <span className="block text-muted-foreground">{m.reason}</span>
                      ) : null}
                      <span className="block text-muted-foreground">
                        {m.transfer_date ? fmt.day(m.transfer_date) : fmt.when(m.at)}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums">{fmt.money(m.amount_paise)}</span>
                  </li>
                ))}
              </ul>
            )}
            <h3 className="text-sm font-semibold">{t("depositDetail.requests")}</h3>
            {q.data.requests.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("depositDetail.noRequests")}</p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border text-sm">
                {q.data.requests.map((r) => (
                  <li
                    key={r.id}
                    className="flex flex-wrap items-baseline justify-between gap-2 p-3"
                  >
                    <span className="min-w-0">
                      <span className="font-medium">{kindLabel(r.kind)}</span>
                      {r.reason ? `: ${r.reason}` : ""}
                      <span className="block text-muted-foreground">{fmt.when(r.created_at)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <StatusChip
                        machine="settlement_request"
                        status={r.status}
                        label={requestLabel(r.status)}
                      />
                      <span className="font-semibold tabular-nums">
                        {fmt.money(r.amount_paise)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const RUN_KINDS = ["daily", "intraday"] as const;
const RUN_STATUSES = ["running", "completed", "no_data", "failed"] as const;
// The chip look of a run: the settlement-run look for running, completed and failed; a day with no data is a finding
// (DBSCHEMA C-193), so it gets the waiting (warning) look of a pending payout.
const RUN_CHIP: Record<string, { machine: "settlement_run" | "payout"; status: string }> = {
  running: { machine: "settlement_run", status: "executing" },
  completed: { machine: "settlement_run", status: "completed" },
  failed: { machine: "settlement_run", status: "failed" },
  no_data: { machine: "payout", status: "pending" },
};

/** Every reconciliation run (newest 50), behind a button under the overview. Read only. */
export function ReconRuns() {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const [open, setOpen] = useState(false);
  const panel = useId();
  const q = useReconRuns(open);
  const kind = (k: string) =>
    (RUN_KINDS as readonly string[]).includes(k)
      ? t(`runs.kind.${k}` as never)
      : t("runs.kind.other");
  const status = (s: string) =>
    (RUN_STATUSES as readonly string[]).includes(s)
      ? t(`runs.status.${s}` as never)
      : t("runs.status.other");
  return (
    <section aria-labelledby={`${panel}-h`} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${panel}-h`} className="text-base font-semibold">
          {t("runs.heading")}
        </h2>
        <Button
          variant="outline"
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? t("runs.hide") : t("runs.show")}
        </Button>
      </div>
      <div id={panel}>
        {!open ? null : q.isError ? (
          <DeskQueryError
            error={q.error}
            headingLevel={3}
            title={t("runs.loadFailed")}
            onRetry={() => void q.refetch()}
          />
        ) : q.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : q.data.length === 0 ? (
          <EmptyState title={t("desk.noRuns")} />
        ) : (
          <Card
            // A table wider than a phone scrolls sideways: the scroller is a named, focusable region (keyboard scroll).
            className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            role="region"
            aria-label={t("runs.heading")}
            tabIndex={0}
          >
            <table className="w-full text-sm">
              <caption className="sr-only">{t("runs.heading")}</caption>
              <thead className="bg-muted text-left">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("runs.col.day")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("runs.col.kind")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("runs.col.status")}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t("runs.col.finished")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t("runs.col.rows")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {q.data.map((r) => (
                  <tr key={r.id}>
                    <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                      {r.recon_date ? fmt.day(r.recon_date) : "—"}
                    </th>
                    <td className="px-3 py-2">{kind(r.kind)}</td>
                    <td className="px-3 py-2">
                      <StatusChip
                        {...(RUN_CHIP[r.status] ?? { machine: "settlement_run", status: r.status })}
                        label={status(r.status)}
                      />
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {r.finished_at ? fmt.when(r.finished_at) : "—"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {t("runs.rows", {
                        seen: r.rows_seen ?? 0,
                        added: r.rows_new ?? 0,
                        refused: r.rows_rejected ?? 0,
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    </section>
  );
}
