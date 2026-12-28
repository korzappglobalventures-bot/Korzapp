import {
  Alert,
  Button,
  EmptyState,
  Field,
  FilterPills,
  Input,
  Select,
  Skeleton,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { DeskLoadError, DeskQueryError } from "../shell/admin-page";
import * as api from "./api";
import { useFinanceFormat } from "./form-kit";
import { ActionForm } from "./linked-accounts";
import {
  useDispute,
  useDisputes,
  useFinanceAction,
  useReconBreak,
  useReconBreaks,
  useReconMarks,
  useReconOverview,
} from "./hooks";
import type { DisputeListItem, ReconBreak } from "./schema";
import { ReconRuns } from "./shop-money";

// The reconciliation break desk and the dispute response desk (docs/RAZORPAY-PLAN.md S6 and S7, DBSCHEMA C-204).
// Nothing here talks to the payment partner and nothing moves money. A break clears only when a later run no longer finds it;
// a dispute is answered in the partner's dashboard and RECORDED here. Notes are append-only.

const BREAK_TYPES = [
  "unknown_payment",
  "amount_mismatch",
  "refund_mismatch",
  "duplicate_payment",
  "missing_settlement",
  "not_at_provider",
  "no_data_day",
  "unmatched_transfer",
  "adjustment_row",
  "row_inconsistent",
  "settlement_inconsistent",
  "books_post_failed",
  "recon_stale",
  "malformed_row",
];
const known = (list: string[], v: string) => (list.includes(v) ? v : "other");

function Notes({
  notes,
}: {
  notes: {
    id: number;
    kind: string;
    body: string;
    created_at: string;
    by: string;
    reference?: string | null | undefined;
  }[];
}) {
  const t = useTranslations("adminFinance");
  const { when } = useFinanceFormat();
  if (notes.length === 0)
    return <p className="text-sm text-muted-foreground">{t("desk.noNotes")}</p>;
  return (
    <ul className="space-y-2">
      {notes.map((n) => (
        <li key={n.id} className="rounded-md border border-border p-2 text-sm">
          <p className="text-xs text-muted-foreground">
            {t.has(`desk.noteKind.${n.kind}` as never)
              ? t(`desk.noteKind.${n.kind}` as never)
              : humaniseCode(n.kind)}{" "}
            · {n.by} · {when(n.created_at)}
          </p>
          <p className="whitespace-pre-wrap">{n.body}</p>
          {n.reference ? (
            <p className="text-xs text-muted-foreground">
              {t("desk.reference")}: {n.reference}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function BreakDetail({ id }: { id: number }) {
  const t = useTranslations("adminFinance");
  const { money, when } = useFinanceFormat();
  const q = useReconBreak(id);
  const act = useFinanceAction(api.noteReconBreak, "finance.noteAdded");
  const [form, setForm] = useState<"note" | "ack" | null>(null);
  if (q.isError) {
    return (
      <DeskLoadError
        title={t("loadFailed.break")}
        headingLevel={3}
        onRetry={() => void q.refetch()}
      />
    );
  }
  if (!q.data) return <Skeleton className="h-40 w-full" />;
  const b = q.data;
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t("desk.subject")}</dt>
        <dd className="break-all">
          {t.has(`desk.subjectType.${b.subject_type}` as never)
            ? t(`desk.subjectType.${b.subject_type}` as never)
            : humaniseCode(b.subject_type)}{" "}
          · {b.subject_id}
        </dd>
        {b.expected_paise !== null && b.actual_paise !== null ? (
          <>
            <dt className="text-muted-foreground">{t("desk.ours")}</dt>
            <dd className="tabular-nums">{money(b.expected_paise)}</dd>
            <dt className="text-muted-foreground">{t("desk.theirs")}</dt>
            <dd className="tabular-nums">{money(b.actual_paise)}</dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">{t("desk.firstSeen")}</dt>
        <dd>{when(b.first_seen_at)}</dd>
        <dt className="text-muted-foreground">{t("desk.lastSeen")}</dt>
        <dd>
          {when(b.last_seen_at)} ({t("desk.seenTimes", { count: b.seen_count })})
        </dd>
      </dl>
      <p className="text-sm">
        <span className="font-medium">{t("desk.suggestedFix")}: </span>
        {b.suggested_fix}
      </p>
      <Notes notes={b.notes} />
      {b.status === "open" ? (
        form ? (
          <ActionForm
            label={form === "ack" ? t("desk.ackLabel") : t("desk.noteLabel")}
            submit={form === "ack" ? t("desk.ackSubmit") : t("desk.noteSubmit")}
            onSubmit={async (text) => {
              await act.mutateAsync({ id: b.id, kind: form, body: text });
              setForm(null);
            }}
            onCancel={() => setForm(null)}
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            {!b.acked_by_me ? (
              <Button type="button" variant="outline" onClick={() => setForm("ack")}>
                {t("desk.ack")}
              </Button>
            ) : (
              <span className="self-center text-sm text-muted-foreground">
                {t("desk.ackedByMe")}
              </span>
            )}
            <Button type="button" variant="outline" onClick={() => setForm("note")}>
              {t("desk.addNote")}
            </Button>
          </div>
        )
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("desk.clearedAt", { when: b.cleared_at ? when(b.cleared_at) : "" })}
        </p>
      )}
    </div>
  );
}

function BreakRow({
  b,
  mark,
}: {
  b: ReconBreak;
  mark: { notes: number; acks: number } | undefined;
}) {
  const t = useTranslations("adminFinance");
  const { money } = useFinanceFormat();
  const [open, setOpen] = useState(false);
  const panel = `break-${b.id}`;
  return (
    <article
      className="space-y-2 rounded-md border border-border p-3"
      aria-label={`${t(`desk.breakType.${known(BREAK_TYPES, b.type)}` as never)} ${b.subject_id}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">
          {t(`desk.breakType.${known(BREAK_TYPES, b.type)}` as never)}
        </h3>
        <span
          className={b.severity === "critical" ? "text-sm font-medium text-destructive" : "text-sm"}
        >
          {t.has(`desk.severity.${b.severity}` as never)
            ? t(`desk.severity.${b.severity}` as never)
            : humaniseCode(b.severity)}
        </span>
      </div>
      <p className="break-all text-sm text-muted-foreground">{b.subject_id}</p>
      {b.amount_paise !== null ? (
        <p className="text-sm tabular-nums">
          {t("desk.difference", { amount: money(b.amount_paise) })}
        </p>
      ) : null}
      {mark ? (
        <p className="text-xs text-muted-foreground">
          {t("desk.marks", { notes: mark.notes, acks: mark.acks })}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
      >
        {open ? t("desk.hide") : t("desk.open")}
      </Button>
      <div id={panel}>{open ? <BreakDetail id={b.id} /> : null}</div>
    </article>
  );
}

/** Breaks found by reconciliation, with an overview of the runs. A person can write notes and say "I am looking at it"; nothing here clears a break. */
export function Reconciliation() {
  const t = useTranslations("adminFinance");
  const { money, when } = useFinanceFormat();
  const [status, setStatus] = useState("open");
  const [severity, setSeverity] = useState("");
  const ov = useReconOverview();
  const q = useReconBreaks(status, severity === "" ? null : severity);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const marks = useReconMarks(items.map((i) => i.id));
  const markOf = new Map((marks.data ?? []).map((m) => [m.break_id, m]));
  const show = useDelayed(q.isPending);
  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">{t("desk.reconIntro")}</p>
      {ov.data ? (
        <section
          aria-labelledby="recon-overview"
          className="space-y-1 rounded-md border border-border p-3 text-sm"
        >
          <h2 id="recon-overview" className="font-semibold">
            {t("desk.overview")}
          </h2>
          <p>
            {(["critical", "warning", "info"] as const)
              .map(
                (s) => `${t(`desk.severity.${s}` as never)}: ${ov.data.open_by_severity[s] ?? 0}`,
              )
              .join(" · ")}
          </p>
          <p className="tabular-nums">
            {t("desk.awaiting", {
              count: ov.data.awaiting_settlement.payments,
              amount: money(ov.data.awaiting_settlement.amount_paise),
            })}
          </p>
          {ov.data.last_runs.length === 0 ? (
            <p className="text-destructive">{t("desk.noRuns")}</p>
          ) : (
            ov.data.last_runs.map((r) => (
              <p key={r.kind} className="text-muted-foreground">
                {t("desk.lastRun", {
                  kind: (t.has(`runs.kind.${r.kind}` as never)
                    ? t(`runs.kind.${r.kind}` as never)
                    : t("runs.kind.other")
                  ).toLowerCase(),
                  status: (t.has(`runs.status.${r.status}` as never)
                    ? t(`runs.status.${r.status}` as never)
                    : t("runs.status.other")
                  ).toLowerCase(),
                  when: r.finished_at ? when(r.finished_at) : "-",
                })}
              </p>
            ))
          )}
          {ov.data.pollers.some((p) => p.consecutive_failures > 0) ? (
            <p className="font-medium text-destructive">{t("desk.pollerFailing")}</p>
          ) : null}
        </section>
      ) : null}
      <ReconRuns />
      <div className="space-y-3">
        <FilterPills
          label={t("desk.statusFilter")}
          options={[
            { value: "open", label: t("desk.statusOpen") },
            { value: "cleared", label: t("desk.statusCleared") },
          ]}
          value={status}
          onValueChange={setStatus}
        />
        <FilterPills
          label={t("desk.severityFilter")}
          options={[
            { value: "", label: t("desk.anySeverity") },
            ...["critical", "warning", "info"].map((s) => ({
              value: s,
              label: t(`desk.severity.${s}` as never),
            })),
          ]}
          value={severity}
          onValueChange={setSeverity}
        />
      </div>
      {q.isError && !q.data ? (
        <DeskQueryError
          error={q.error}
          title={t("loadFailed.recon")}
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
          title={
            status === "open" && severity === "" ? t("desk.noBreaks") : t("desk.noBreaksFiltered")
          }
          secondaryAction={
            status !== "open" || severity !== "" ? (
              <Button
                variant="outline"
                onClick={() => {
                  setStatus("open");
                  setSeverity("");
                }}
              >
                {t("desk.showOpen")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        items.map((b) => <BreakRow key={b.id} b={b} mark={markOf.get(b.id)} />)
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

const CHECKS = [
  "order_matched",
  "payment_captured",
  "shipment_delivered",
  "delivery_code_verified",
  "delivery_photo",
  "delivery_inside_radius",
  "invoice_issued",
  "no_refund_made",
];
const NOTE_KINDS = ["note", "evidence", "responded", "decision"] as const;

function DisputeDetail({ id }: { id: string }) {
  const t = useTranslations("adminFinance");
  const q = useDispute(id);
  const note = useFinanceAction(api.noteDispute, "finance.noteAdded");
  const review = useFinanceAction(api.reviewDisputeDone, "finance.disputeReviewed");
  const [kind, setKind] = useState<(typeof NOTE_KINDS)[number]>("note");
  const [form, setForm] = useState(false);
  const [reference, setReference] = useState("");
  const [reviewForm, setReviewForm] = useState(false);
  const { money, when, method } = useFinanceFormat();
  if (q.isError) {
    return (
      <DeskLoadError
        title={t("loadFailed.dispute")}
        headingLevel={3}
        onRetry={() => void q.refetch()}
      />
    );
  }
  if (!q.data) return <Skeleton className="h-64 w-full" />;
  const { dispute: d, evidence: ev, checklist, notes } = q.data;
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <p className="text-xs text-muted-foreground">{t("desk.disputeIntro")}</p>
      <section aria-label={t("desk.checklist")} className="space-y-1">
        <h3 className="text-sm font-semibold">{t("desk.checklist")}</h3>
        <ul className="space-y-0.5 text-sm">
          {checklist.map((c) => (
            <li key={c.code}>
              <span aria-hidden="true">{c.present ? "✓" : "✗"} </span>
              <span className={c.present ? "" : "text-destructive"}>
                {t(`desk.check.${known(CHECKS, c.code)}` as never)}
              </span>
              <span className="sr-only"> {c.present ? t("desk.yes") : t("desk.no")}</span>
            </li>
          ))}
        </ul>
      </section>
      {ev ? (
        <section aria-label={t("desk.evidence")} className="space-y-1 text-sm">
          <h3 className="font-semibold">{t("desk.evidence")}</h3>
          <p>
            {ev.order.order_no} · {t("desk.placed", { when: when(ev.order.placed_at) })} ·{" "}
            {money(ev.order.grand_total_paise)} · {method(ev.order.payment_method)}
          </p>
          <p className="text-muted-foreground">
            {t("desk.shipTo", {
              place: [ev.order.ship_to_city, ev.order.ship_to_pincode].filter(Boolean).join(" "),
            })}
          </p>
          {ev.payment ? (
            <p>
              {t("desk.paid", {
                amount: money(ev.payment.amount_paise),
                when: ev.payment.captured_at ? when(ev.payment.captured_at) : "-",
              })}
            </p>
          ) : null}
          <ul className="list-disc pl-5">
            {ev.items.map((i, n) => (
              <li key={n}>
                {i.title ?? "-"} × {i.qty} · {money(i.line_total_paise)}{" "}
                {i.seller_name ? `· ${i.seller_name}` : ""}
              </li>
            ))}
          </ul>
          {ev.shipments.map((s, n) => (
            <p key={n}>
              {t("desk.shipment", {
                mode: humaniseCode(s.delivery_mode).toLowerCase(),
                status: humaniseCode(s.status).toLowerCase(),
              })}
              {s.delivered_at ? ` · ${when(s.delivered_at)}` : ""}
              {s.proof
                ? ` · ${t("desk.proofLine", {
                    code: s.proof.code_verified ? t("desk.yes") : t("desk.no"),
                    photo: s.proof.photo_attached ? t("desk.yes") : t("desk.no"),
                    gps: s.proof.gps_verdict
                      ? humaniseCode(s.proof.gps_verdict).toLowerCase()
                      : "-",
                  })}`
                : ` · ${t("desk.noProof")}`}
              {s.invoice_number ? ` · ${s.invoice_number}` : ""}
            </p>
          ))}
          {ev.refunds.length > 0 ? (
            <p>
              {t("desk.refunds", {
                list: ev.refunds
                  .map((r) => `${money(r.amount_paise)} (${humaniseCode(r.status).toLowerCase()})`)
                  .join(", "),
              })}
            </p>
          ) : null}
        </section>
      ) : null}
      <section aria-label={t("desk.notes")} className="space-y-2">
        <h3 className="text-sm font-semibold">{t("desk.notes")}</h3>
        <Notes notes={notes} />
      </section>
      {d.needs_review ? (
        reviewForm ? (
          <ActionForm
            label={t("desk.reviewLabel")}
            submit={t("desk.reviewSubmit")}
            min={5}
            onSubmit={async (text) => {
              await review.mutateAsync({ id, note: text });
              setReviewForm(false);
            }}
            onCancel={() => setReviewForm(false)}
          />
        ) : (
          <Button type="button" variant="outline" onClick={() => setReviewForm(true)}>
            {t("desk.reviewDone")}
          </Button>
        )
      ) : null}
      {form ? (
        <div className="space-y-3">
          <Field label={t("desk.kind")} className="max-w-xs">
            {(c) => (
              <Select
                {...c}
                value={kind}
                onChange={(e) => setKind(e.target.value as (typeof NOTE_KINDS)[number])}
              >
                {NOTE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`desk.noteKind.${k}` as never)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {kind === "responded" ? (
            <Field
              label={t("desk.reference")}
              optionalLabel={t("form.optional")}
              className="max-w-xs"
            >
              {(c) => (
                <Input
                  {...c}
                  maxLength={200}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              )}
            </Field>
          ) : null}
          <ActionForm
            label={t(`desk.noteHelp.${kind}` as never)}
            submit={t("desk.noteSubmit")}
            onSubmit={async (text) => {
              await note.mutateAsync({
                id,
                kind,
                body: text,
                reference: kind === "responded" && reference.trim() ? reference.trim() : null,
              });
              setForm(false);
              setReference("");
            }}
            onCancel={() => setForm(false)}
          />
        </div>
      ) : (
        <Button type="button" variant="outline" onClick={() => setForm(true)}>
          {t("desk.addNote")}
        </Button>
      )}
    </div>
  );
}

function DisputeRow({ d }: { d: DisputeListItem }) {
  const t = useTranslations("adminFinance");
  const { money, when } = useFinanceFormat();
  const [open, setOpen] = useState(false);
  const panel = `dispute-${d.id}`;
  return (
    <article
      className="space-y-2 rounded-md border border-border p-3"
      aria-label={`${t("desk.disputeOf", { order: d.order_no ?? t("desk.noOrder") })}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">{d.order_no ?? t("desk.noOrder")}</h3>
        <span className="text-sm tabular-nums">{money(d.amount_paise)}</span>
      </div>
      <p className="text-sm text-muted-foreground">
        {t.has(`disputes.status.${d.status}` as never)
          ? t(`disputes.status.${d.status}` as never)
          : humaniseCode(d.status)}
        {d.phase ? ` · ${humaniseCode(d.phase)}` : ""}
        {d.respond_by ? ` · ${t("desk.respondBy", { when: when(d.respond_by) })}` : ""}
      </p>
      {d.overdue ? (
        <p className="text-sm font-medium text-destructive">{t("disputes.overdue")}</p>
      ) : null}
      {d.needs_review ? (
        <p className="text-sm font-medium text-destructive">{t("disputes.needsReview")}</p>
      ) : null}
      {d.responded ? <p className="text-sm">{t("desk.respondedBadge")}</p> : null}
      <Button
        type="button"
        variant="outline"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
      >
        {open ? t("desk.hide") : t("desk.open")}
      </Button>
      <div id={panel}>{open ? <DisputeDetail id={d.id} /> : null}</div>
    </article>
  );
}

/** Disputes with the evidence we hold. The answer itself is given in the payment partner's dashboard; staff record that here. */
export function DisputeDesk() {
  const t = useTranslations("adminFinance");
  const [status, setStatus] = useState("action");
  const q = useDisputes(status);
  const show = useDelayed(q.isPending);
  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-muted-foreground">{t("desk.disputesIntro")}</p>
      <FilterPills
        label={t("desk.statusFilter")}
        options={["action", "review", "won", "lost", "closed", "all"].map((s) => ({
          value: s,
          label: t(`desk.disputeFilter.${s}` as never),
        }))}
        value={status}
        onValueChange={setStatus}
      />
      {q.isError ? (
        <DeskQueryError
          error={q.error}
          title={t("loadFailed.disputes")}
          onRetry={() => void q.refetch()}
        />
      ) : q.isPending ? (
        show ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <div className="h-48" />
        )
      ) : (q.data ?? []).length === 0 ? (
        <EmptyState
          title={status === "action" ? t("desk.noDisputes") : t("desk.noDisputesFiltered")}
          secondaryAction={
            status !== "action" ? (
              <Button variant="outline" onClick={() => setStatus("action")}>
                {t("desk.showAction")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        (q.data ?? []).map((d) => <DisputeRow key={d.id} d={d} />)
      )}
    </div>
  );
}
