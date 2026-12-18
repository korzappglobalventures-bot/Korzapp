import { formatPaise } from "@korza/shared";
import { Alert, Button, EmptyState, Skeleton, formatDateTime, useDelayed } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import * as api from "./api";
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

// The reconciliation break desk and the dispute response desk (docs/RAZORPAY-PLAN.md S6 and S7, DBSCHEMA C-204).
// Nothing here talks to the payment partner and nothing moves money. A break clears only when a later run no longer finds it;
// a dispute is answered in the partner's dashboard and RECORDED here. Notes are append-only.

const money = (p: number) => formatPaise(p, "en");
const when = (v: string) => formatDateTime(v, "en");
const selectClass =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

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
  if (notes.length === 0)
    return <p className="text-sm text-muted-foreground">{t("desk.noNotes")}</p>;
  return (
    <ul className="space-y-2">
      {notes.map((n) => (
        <li key={n.id} className="rounded-md border border-border p-2 text-sm">
          <p className="text-xs text-muted-foreground">
            {t(`desk.noteKind.${n.kind}` as never)} · {n.by} · {when(n.created_at)}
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
  const q = useReconBreak(id);
  const act = useFinanceAction(api.noteReconBreak);
  const [form, setForm] = useState<"note" | "ack" | null>(null);
  if (q.isError) return <Alert variant="error">{t("errorTitle")}</Alert>;
  if (!q.data) return <Skeleton className="h-16 w-full" />;
  const b = q.data;
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t("desk.subject")}</dt>
        <dd className="break-all">
          {t(`desk.subjectType.${b.subject_type}` as never)} · {b.subject_id}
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
              <Button type="button" variant="secondary" onClick={() => setForm("ack")}>
                {t("desk.ack")}
              </Button>
            ) : (
              <span className="self-center text-sm text-muted-foreground">
                {t("desk.ackedByMe")}
              </span>
            )}
            <Button type="button" variant="ghost" onClick={() => setForm("note")}>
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
          {t(`desk.severity.${b.severity}` as never)}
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
        variant="ghost"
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
  const [status, setStatus] = useState("open");
  const [severity, setSeverity] = useState("");
  const ov = useReconOverview();
  const q = useReconBreaks(status, severity === "" ? null : severity);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const marks = useReconMarks(items.map((i) => i.id));
  const markOf = new Map((marks.data ?? []).map((m) => [m.break_id, m]));
  const show = useDelayed(q.isPending);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("desk.reconIntro")}</p>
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
                  kind: r.kind,
                  status: r.status,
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
      <div className="grid max-w-md grid-cols-2 gap-3">
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("desk.statusFilter")}</span>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="open">{t("desk.statusOpen")}</option>
            <option value="cleared">{t("desk.statusCleared")}</option>
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("desk.severityFilter")}</span>
          <select
            className={selectClass}
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
          >
            <option value="">{t("desk.anySeverity")}</option>
            {["critical", "warning", "info"].map((s) => (
              <option key={s} value={s}>
                {t(`desk.severity.${s}` as never)}
              </option>
            ))}
          </select>
        </label>
      </div>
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
        <EmptyState title={t("desk.noBreaks")} />
      ) : (
        items.map((b) => <BreakRow key={b.id} b={b} mark={markOf.get(b.id)} />)
      )}
      {q.hasNextPage ? (
        <Button type="button" variant="ghost" onClick={() => void q.fetchNextPage()}>
          {t("desk.more")}
        </Button>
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
  const note = useFinanceAction(api.noteDispute);
  const review = useFinanceAction(api.reviewDisputeDone);
  const [kind, setKind] = useState<(typeof NOTE_KINDS)[number]>("note");
  const [form, setForm] = useState(false);
  const [reference, setReference] = useState("");
  const [reviewForm, setReviewForm] = useState(false);
  if (q.isError) return <Alert variant="error">{t("errorTitle")}</Alert>;
  if (!q.data) return <Skeleton className="h-24 w-full" />;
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
            {money(ev.order.grand_total_paise)} · {ev.order.payment_method}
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
              {t("desk.shipment", { mode: s.delivery_mode, status: s.status })}
              {s.delivered_at ? ` · ${when(s.delivered_at)}` : ""}
              {s.proof
                ? ` · ${t("desk.proofLine", {
                    code: s.proof.code_verified ? t("desk.yes") : t("desk.no"),
                    photo: s.proof.photo_attached ? t("desk.yes") : t("desk.no"),
                    gps: s.proof.gps_verdict ?? "-",
                  })}`
                : ` · ${t("desk.noProof")}`}
              {s.invoice_number ? ` · ${s.invoice_number}` : ""}
            </p>
          ))}
          {ev.refunds.length > 0 ? (
            <p>
              {t("desk.refunds", {
                list: ev.refunds.map((r) => `${money(r.amount_paise)} (${r.status})`).join(", "),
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
          <Button type="button" variant="secondary" onClick={() => setReviewForm(true)}>
            {t("desk.reviewDone")}
          </Button>
        )
      ) : null}
      {form ? (
        <div className="space-y-2">
          <label className="block max-w-xs space-y-1 text-sm">
            <span className="font-medium">{t("desk.kind")}</span>
            <select
              className={selectClass}
              value={kind}
              onChange={(e) => setKind(e.target.value as (typeof NOTE_KINDS)[number])}
            >
              {NOTE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`desk.noteKind.${k}` as never)}
                </option>
              ))}
            </select>
          </label>
          {kind === "responded" ? (
            <label className="block max-w-xs space-y-1 text-sm">
              <span className="font-medium">{t("desk.reference")}</span>
              <input
                className={selectClass}
                type="text"
                maxLength={200}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </label>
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
        <Button type="button" variant="ghost" onClick={() => setForm(true)}>
          {t("desk.addNote")}
        </Button>
      )}
    </div>
  );
}

function DisputeRow({ d }: { d: DisputeListItem }) {
  const t = useTranslations("adminFinance");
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
        {t(`disputes.status.${d.status}` as never)}
        {d.phase ? ` · ${d.phase}` : ""}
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
        variant="ghost"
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
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("desk.disputesIntro")}</p>
      <label className="block max-w-xs space-y-1 text-sm">
        <span className="font-medium">{t("desk.statusFilter")}</span>
        <select className={selectClass} value={status} onChange={(e) => setStatus(e.target.value)}>
          {["action", "review", "won", "lost", "closed", "all"].map((s) => (
            <option key={s} value={s}>
              {t(`desk.disputeFilter.${s}` as never)}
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
      ) : (q.data ?? []).length === 0 ? (
        <EmptyState title={t("desk.noDisputes")} />
      ) : (
        (q.data ?? []).map((d) => <DisputeRow key={d.id} d={d} />)
      )}
    </div>
  );
}
