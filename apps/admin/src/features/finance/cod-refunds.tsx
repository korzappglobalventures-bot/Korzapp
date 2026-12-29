import { Alert, Button, Card, EmptyState, FilterPills, Skeleton, useDelayed } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { useFinanceAccess } from "./access";
import * as api from "./api";
import { ConfirmAct, MiniForm, ReasonDialog, useFinanceFormat } from "./form-kit";
import { useCodRefunds, useFinanceAction } from "./hooks";
import type { CodRefund, CodRefundStatus } from "./schema";

// Refunds of cash on delivery returns (migration 0288, DBSCHEMA C-288, docs/RETURNS-COD-PLAN.md section 2). A different person approves than records the transfer.
// Nothing here moves money and nothing is posted to the books yet: staff record a transfer they made elsewhere. The full UPI id or account number is not
// readable by anyone (it needs the key service), so the screen shows only its kind and last four characters.

const STATUSES: readonly CodRefundStatus[] = [
  "awaiting_destination",
  "to_pay",
  "approved",
  "processing",
  "paid",
  "failed",
  "rejected",
];
const METHODS = ["upi", "imps", "neft"] as const;

function Row({ r }: { r: CodRefund }) {
  const t = useTranslations("adminFinance");
  const fmt = useFinanceFormat();
  const access = useFinanceAccess();
  const decide = useFinanceAction(api.decideCodRefund, (v: { decision: "approve" | "reject" }) =>
    v.decision === "approve" ? "finance.codRefundApproved" : "finance.codRefundRejected",
  );
  const start = useFinanceAction(api.startCodRefund, "finance.codRefundStarted");
  const record = useFinanceAction(api.recordCodRefund, "finance.codRefundRecorded");
  const fail = useFinanceAction(api.failCodRefund, "finance.codRefundFailed");
  const [recording, setRecording] = useState(false);
  const canApprove = access.has("settlement.approve");
  const canPrepare = access.has("settlement.prepare");
  const d = r.destination;
  const f = r.refund;
  const amount = r.amount_paise === null ? "-" : fmt.money(r.amount_paise);
  return (
    <Card className="space-y-3 p-4" data-testid="cod-refund-row">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          {r.short_code} · {t("codRefunds.order", { order: r.order_no ?? "-" })}
        </p>
        <p className="text-sm font-medium">{t(`codRefunds.status.${r.status}` as never)}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">{t("codRefunds.amount")}</dt>
        <dd className="tabular-nums">{amount}</dd>
        <dt className="text-muted-foreground">{t("codRefunds.shop")}</dt>
        <dd>{r.seller_name ?? "-"}</dd>
        <dt className="text-muted-foreground">{t("codRefunds.sendTo")}</dt>
        <dd>
          {d
            ? d.kind === "upi"
              ? t("codRefunds.toUpi", { tail: `••••${d.last4}` })
              : t("codRefunds.toBank", {
                  tail: `••••${d.last4}`,
                  ifsc: d.ifsc ?? "-",
                  name: d.holder_name ?? "-",
                })
            : t("codRefunds.noDestination")}
        </dd>
        {f?.approved_at ? (
          <>
            <dt className="text-muted-foreground">{t("codRefunds.approvedAt")}</dt>
            <dd>{fmt.when(f.approved_at)}</dd>
          </>
        ) : null}
        {f?.decision_reason ? (
          <>
            <dt className="text-muted-foreground">{t("codRefunds.rejectReason")}</dt>
            <dd>{f.decision_reason}</dd>
          </>
        ) : null}
        {f?.paid_at ? (
          <>
            <dt className="text-muted-foreground">{t("codRefunds.paid")}</dt>
            <dd>
              {f.method ? fmt.method(f.method) : "-"} · {f.utr ?? "-"} ·{" "}
              {f.transfer_date ? fmt.day(f.transfer_date) : "-"}
            </dd>
          </>
        ) : null}
        {f?.fail_reason ? (
          <>
            <dt className="text-muted-foreground">{t("codRefunds.failReason")}</dt>
            <dd>{f.fail_reason}</dd>
          </>
        ) : null}
      </dl>
      {r.status === "awaiting_destination" ? (
        <p className="text-sm text-muted-foreground">{t("codRefunds.waitingCustomer")}</p>
      ) : null}
      {r.status === "paid" && f && f.booked !== true ? (
        <p className="text-sm text-muted-foreground">{t("codRefunds.notBooked")}</p>
      ) : null}
      {(r.status === "to_pay" || r.status === "rejected") && canApprove ? (
        <div className="flex flex-wrap gap-2">
          <ConfirmAct
            trigger={t("codRefunds.approve")}
            title={t("codRefunds.approveTitle", { amount, code: r.short_code })}
            description={t("codRefunds.approveBody")}
            confirmLabel={t("codRefunds.approveConfirm")}
            onConfirm={() =>
              decide.mutateAsync({
                returnId: r.return_id,
                decision: "approve",
                reason: null,
                version: r.version,
              })
            }
          />
          {r.status === "to_pay" ? (
            <ReasonDialog
              trigger={t("codRefunds.reject")}
              title={t("codRefunds.rejectTitle", { code: r.short_code })}
              confirmLabel={t("codRefunds.rejectConfirm")}
              onConfirm={(reason) =>
                decide.mutateAsync({
                  returnId: r.return_id,
                  decision: "reject",
                  reason,
                  version: r.version,
                })
              }
            />
          ) : null}
        </div>
      ) : null}
      {(r.status === "approved" || r.status === "processing") && canPrepare ? (
        recording ? (
          <MiniForm
            title={t("codRefunds.recordTitle", { amount, code: r.short_code })}
            fields={[
              {
                name: "method",
                label: t("codRefunds.method"),
                kind: "select",
                options: METHODS.map((m) => ({ value: m, label: fmt.method(m) })),
              },
              {
                name: "utr",
                label: t("codRefunds.utr"),
                hint: t("codRefunds.utrHint"),
                missing: t("form.enterReference"),
              },
              { name: "date", label: t("codRefunds.date"), kind: "date" },
            ]}
            submit={t("codRefunds.record")}
            onCancel={() => setRecording(false)}
            onSubmit={async (v) => {
              await record.mutateAsync({
                returnId: r.return_id,
                method: v.method!,
                utr: v.utr!.trim(),
                date: v.date!,
              });
              setRecording(false);
            }}
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            {r.status === "approved" ? (
              <ConfirmAct
                trigger={t("codRefunds.start")}
                title={t("codRefunds.startTitle", { amount, code: r.short_code })}
                description={t("codRefunds.startBody")}
                confirmLabel={t("codRefunds.startConfirm")}
                onConfirm={() => start.mutateAsync(r.return_id)}
              />
            ) : null}
            <Button variant="outline" onClick={() => setRecording(true)}>
              {t("codRefunds.recordTrigger")}
            </Button>
            <ReasonDialog
              trigger={t("codRefunds.fail")}
              title={t("codRefunds.failTitle", { code: r.short_code })}
              description={t("codRefunds.failBody")}
              confirmLabel={t("codRefunds.failConfirm")}
              onConfirm={(reason) => fail.mutateAsync({ returnId: r.return_id, reason })}
            />
          </div>
        )
      ) : null}
    </Card>
  );
}

/** Admin Finance "COD refunds" tab: returns of cash orders whose refund staff send by hand. */
export function CodRefunds() {
  const t = useTranslations("adminFinance");
  const [status, setStatus] = useState<string>("");
  const q = useCodRefunds(status === "" ? null : status);
  const show = useDelayed(q.isPending);
  const first = q.data?.pages[0];
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">{t("codRefunds.intro")}</p>
      <Alert variant="info">{t("codRefunds.noMoneyMoves")}</Alert>
      <FilterPills
        label={t("codRefunds.filter")}
        options={[
          { value: "", label: t("codRefunds.all") },
          ...STATUSES.map((s) => ({
            value: s,
            label: t(`codRefunds.status.${s}` as never),
            count: first?.counts[s] || undefined,
          })),
        ]}
        value={status}
        onValueChange={setStatus}
      />
      {q.isError && !q.data ? (
        <DeskQueryError
          error={q.error}
          title={t("loadFailed.codRefunds")}
          onRetry={() => void q.refetch()}
        />
      ) : q.isPending ? (
        show ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <div className="h-48" />
        )
      ) : items.length === 0 ? (
        <EmptyState title={status === "" ? t("codRefunds.empty") : t("codRefunds.emptyFiltered")} />
      ) : (
        items.map((r) => <Row key={r.return_id} r={r} />)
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
