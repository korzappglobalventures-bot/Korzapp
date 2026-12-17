// Reconciliation pass (docs/RAZORPAY-PLAN.md D4 and J "S6"; docs/05-system-design.md section 31). The worker only FETCHES and FORWARDS: it pages through
// Razorpay's settlement reconciliation report for one day and hands every row, untouched, to the database (api.recon_ingest_rows). All matching, all breaks and
// all postings are decided in SQL (parties.recon_evaluate, migration 0193) with a tolerance of zero paise. Nothing here can change money.
//
// What is read: GET /v1/settlements/recon/combined (one call per page of up to 1000 rows) and, for a captured payment of ours that the report never showed,
// GET /v1/orders/{id}/payments (fetchPaymentStatus). Both are plain reads; neither is retried inside a pass (the poller backs off and the next pass starts from
// the database state). A failure ends the run as `failed` with a short class, never a message.
//
// [UNVERIFIED] on a real account (plan Q19, Q39): that `skip` pages a day with more than one page of rows, and the exact top-level shape of the answer. Both are
// the documented shape; the first test-mode day must confirm them.
import type { PaymentProvider, ReconRow } from "../adapters/provider.js";
import { RazorpayApiError } from "../adapters/razorpay-http.js";
import type { Db, Log } from "../types.js";
import { classifyError } from "./backoff.js";

export const RECON_PAGE_SIZE = 1000;
/** A day with more than this many pages (20 000 rows) is not read: the run fails loudly instead of posting half a settlement. */
export const RECON_MAX_PAGES = 20;
export const RECON_MAX_RUNS_PER_PASS = 2;
export const RECON_MAX_CHECKS_PER_PASS = 20;

export interface ReconDeps {
  db: Db;
  provider: PaymentProvider;
  providerName: string;
  log: Log;
  /** pause between Razorpay calls, a pacing guard (no numeric limit is published, plan S-ERR) */
  paceMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface DueItem {
  date: string;
  kind: "daily" | "intraday";
}

export interface ReconDaySummary {
  runId: string;
  status: string;
  pages: number;
  rows: number;
  rejected: number;
  summary: unknown;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function splitDate(d: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) throw new Error("bad_due_date");
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

/** Maps a failure to the short code stored on the run (payments.recon_run.error_code: lower-case letters, digits, underscore). */
export function runErrorCode(err: unknown): string {
  const c = classifyError(err).errorClass;
  const lower = c.replace(/[A-Z]/g, (x) => "_" + x.toLowerCase()).replace(/^_/, "");
  return /^[a-z0-9_]{1,64}$/.test(lower) ? lower : "error";
}

/** One day, start to end. Returns null when another worker already runs that day. Throws after the run is closed as failed. */
export async function runReconDay(deps: ReconDeps, due: DueItem): Promise<ReconDaySummary | null> {
  const sleep = deps.sleep ?? defaultSleep;
  const { year, month, day } = splitDate(due.date);
  let runId: string;
  try {
    const r = await deps.db.query(`select api.recon_begin_run($1, $2::date, $3) as id`, [
      deps.providerName,
      due.date,
      due.kind,
    ]);
    runId = String(r.rows[0]?.id);
  } catch (err) {
    if (err instanceof Error && /run_in_progress/.test(err.message)) return null;
    throw err;
  }
  let pages = 0;
  let rows = 0;
  let rejected = 0;
  try {
    if (!deps.provider.fetchReconPage) throw new Error("provider_has_no_report");
    for (let skip = 0; ; skip += RECON_PAGE_SIZE) {
      if (pages >= RECON_MAX_PAGES) throw new Error("too_many_pages");
      if (pages > 0 && deps.paceMs) await sleep(deps.paceMs);
      const page = await deps.provider.fetchReconPage({
        year,
        month,
        day,
        count: RECON_PAGE_SIZE,
        skip,
      });
      pages += 1;
      if (page.items.length > 0) {
        const ing = await deps.db.query(
          `select api.recon_ingest_rows($1::bigint, $2::jsonb) as r`,
          [runId, JSON.stringify(page.items satisfies ReconRow[])],
        );
        const r = ing.rows[0]?.r as { seen?: number; rejected?: number } | undefined;
        rows += page.items.length;
        rejected += r?.rejected ?? 0;
      }
      if (page.items.length < RECON_PAGE_SIZE) break;
    }
  } catch (err) {
    const code = runErrorCode(err);
    await deps.db.query(`select api.recon_finish_run($1::bigint, 'failed', $2)`, [runId, code]);
    deps.log.warn(
      { run_id: runId, date: due.date, kind: due.kind, error_class: code, pages },
      "recon: run failed",
    );
    throw err;
  }
  const fin = await deps.db.query(`select api.recon_finish_run($1::bigint, 'completed') as r`, [
    runId,
  ]);
  const out = fin.rows[0]?.r as { status?: string; summary?: unknown } | undefined;
  deps.log.info(
    {
      run_id: runId,
      date: due.date,
      kind: due.kind,
      pages,
      rows,
      rejected,
      status: out?.status,
      summary: out?.summary,
    },
    "recon: run finished",
  );
  return { runId, status: out?.status ?? "unknown", pages, rows, rejected, summary: out?.summary };
}

interface Candidate {
  attempt_id: string;
  provider_payment_id: string;
  provider_order_id: string;
}

export interface CheckSummary {
  checked: number;
  captured: number;
  notCaptured: number;
  errors: number;
}

/**
 * Captured payments of ours that the report never showed: ask Razorpay once about each (bounded). captured -> missing_settlement; anything else ->
 * not_at_provider. An error is NOT an answer: nothing is reported for that payment and the next pass asks again. A retryable error stops the pass at once and
 * is rethrown so the poller backs off.
 */
export async function verifyUnsettled(deps: ReconDeps): Promise<CheckSummary> {
  const sleep = deps.sleep ?? defaultSleep;
  const out: CheckSummary = { checked: 0, captured: 0, notCaptured: 0, errors: 0 };
  const list = await deps.db.query(`select api.recon_unsettled_candidates($1, $2) as r`, [
    deps.providerName,
    RECON_MAX_CHECKS_PER_PASS,
  ]);
  const cands = ((list.rows[0]?.r as Candidate[] | undefined) ?? []).slice(
    0,
    RECON_MAX_CHECKS_PER_PASS,
  );
  let retryable: unknown;
  for (const c of cands) {
    if (out.checked > 0 && deps.paceMs) await sleep(deps.paceMs);
    out.checked += 1;
    try {
      const st = await deps.provider.fetchPaymentStatus(c.provider_order_id);
      const sameCapture = st.status === "SUCCESS" && st.providerPaymentId === c.provider_payment_id;
      const state = sameCapture ? "captured" : "not_captured";
      const observed = st.status === "SUCCESS" ? st.providerPaymentId : null;
      await deps.db.query(`select api.recon_report_provider_check($1, $2::uuid, $3, $4) as r`, [
        deps.providerName,
        c.attempt_id,
        state,
        observed,
      ]);
      if (sameCapture) out.captured += 1;
      else out.notCaptured += 1;
    } catch (err) {
      out.errors += 1;
      deps.log.warn(
        { attempt_id: c.attempt_id, error_class: classifyError(err).errorClass },
        "recon: provider check failed",
      );
      if (err instanceof RazorpayApiError && err.retryable) {
        retryable = err;
        break;
      }
    }
  }
  if (retryable) throw retryable;
  return out;
}

/** The recon handler body: what the database says is due (at most two days), then the unsettled checks. */
export async function reconPass(deps: ReconDeps): Promise<{ runs: number; checks: CheckSummary }> {
  const due = await deps.db.query(`select api.recon_schedule_due($1) as r`, [deps.providerName]);
  const items = ((due.rows[0]?.r as DueItem[] | undefined) ?? []).slice(0, RECON_MAX_RUNS_PER_PASS);
  let runs = 0;
  for (const item of items) {
    const done = await runReconDay(deps, item);
    if (done) runs += 1;
  }
  const checks = await verifyUnsettled(deps);
  return { runs, checks };
}
