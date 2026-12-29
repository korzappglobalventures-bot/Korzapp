import { supabase } from "../../lib/supabase";
import {
  auditSchema,
  codAccountsSchema,
  codRefundsSchema,
  depositQueueSchema,
  deadLettersSchema,
  financeSellersSchema,
  disputeDetailSchema,
  disputeListSchema,
  goLiveSchema,
  linkedAccountsSchema,
  manualRefundsSchema,
  paymentsAlertsSchema,
  paymentsOverviewSchema,
  queueSchema,
  reconBreakDetailSchema,
  reconBreaksSchema,
  reconMarksSchema,
  reconOverviewSchema,
  reconRunsSchema,
  sellerDepositSchema,
  sellerFinanceSchema,
  type Audit,
  type CodAccounts,
  type CodRefunds,
  type DeadLetters,
  type DepositQueue,
  type DisputeDetail,
  type DisputeListItem,
  type FinanceSellers,
  type GoLive,
  type LinkedAccounts,
  type ManualRefunds,
  type PaymentsAlerts,
  type PaymentsOverview,
  type Queue,
  type ReconBreakDetail,
  type ReconBreaks,
  type ReconOverview,
  type ReconRuns,
  type SellerDeposit,
  type SellerFinance,
} from "./schema";

/** PostgREST errors carry the machine code in `message`. */
export class FinanceApiError extends Error {}

async function call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new FinanceApiError(error.message);
  return data;
}

/** Shops past KYC by name or city, for a finance role that cannot use the seller directory. */
export const searchFinanceSellers = async (query: string): Promise<FinanceSellers> =>
  financeSellersSchema.parse(
    await call("admin_finance_sellers", { p_query: query.trim(), p_limit: 8 }),
  );

export const fetchQueue = async (status: string | null, after: Queue["next"]): Promise<Queue> =>
  queueSchema.parse(
    await call("admin_settlement_queue", { p_status: status, p_limit: 25, p_after: after }),
  );
export const fetchCod = async (): Promise<CodAccounts> =>
  codAccountsSchema.parse(await call("admin_cod_accounts", { p_limit: 50 }));
export const fetchDeposits = async (): Promise<DepositQueue> =>
  depositQueueSchema.parse(await call("admin_deposit_queue"));
export const fetchSellerFinance = async (sellerId: string): Promise<SellerFinance> =>
  sellerFinanceSchema.parse(await call("admin_seller_finance", { p_seller_id: sellerId }));

export const fetchSellerDeposit = async (sellerId: string): Promise<SellerDeposit> =>
  sellerDepositSchema.parse(await call("admin_seller_deposit", { p_seller_id: sellerId }));
export const fetchReconRuns = async (): Promise<ReconRuns> =>
  reconRunsSchema.parse(await call("admin_recon_runs", { p_limit: 50 }));
/** Manual payouts (bank transfer recorded by hand) or route (held transfers through the payment partner); reason required. */
export const setPayoutMode = (a: { sellerId: string; mode: "manual" | "route"; reason: string }) =>
  call("admin_set_payout_mode", { p_seller_id: a.sellerId, p_mode: a.mode, p_reason: a.reason });

export const decideSettlement = (a: {
  id: string;
  decision: "approve" | "reject";
  reason: string | null;
  version: number;
}) =>
  call("admin_settlement_decide", {
    p_request_id: a.id,
    p_decision: a.decision,
    p_reason: a.reason,
    p_expected_version: a.version,
  });
export const startSettlement = (id: string) => call("admin_settlement_start", { p_request_id: id });
export const failSettlement = (id: string, reason: string) =>
  call("admin_settlement_fail", { p_request_id: id, p_reason: reason });
export const recordPayout = (a: {
  id: string;
  method: string;
  utr: string;
  date: string;
  proofPath?: string | null;
}) =>
  call("admin_record_payout", {
    p_request_id: a.id,
    p_method: a.method,
    p_utr: a.utr,
    p_transfer_date: a.date,
    p_proof_path: a.proofPath ?? null,
  });

/** Test system only: true when the database carries the dev marker. Any failure means off. */
export const fetchFlashEnabled = async (): Promise<boolean> => {
  try {
    return (await call("dev_flash_enabled")) === true;
  } catch {
    return false;
  }
};
/** Test system only: complete an open settlement request at once with a test reference (no real transfer). */
export const flashSettle = (id: string) => call("dev_flash_settle_request", { p_request_id: id });

export const PROOF_MAX_BYTES = 2 * 1024 * 1024;
const PROOF_EXT: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
};
export const proofExtension = (mime: string): string | null => PROOF_EXT[mime] ?? null;

/** Uploads the proof of a manual transfer to the private payout-proof bucket (staff only). Returns the object path to record. */
export async function uploadProof(requestId: string, file: File): Promise<string> {
  const ext = proofExtension(file.type);
  if (!ext) throw new FinanceApiError("file_type");
  if (file.size > PROOF_MAX_BYTES) throw new FinanceApiError("file_size");
  const path = `payouts/${requestId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage
    .from("payout-proof")
    .upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new FinanceApiError("network");
  return path;
}

/** Best effort: removes an upload that no payout recorded (the policy refuses a file a payout points at). */
export async function removeProof(path: string): Promise<void> {
  try {
    await supabase.storage.from("payout-proof").remove([path]);
  } catch {
    /* a leftover unreferenced file is harmless */
  }
}

/** A link that works for one minute. Staff only (storage policy). */
export async function proofUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from("payout-proof").createSignedUrl(path, 60);
  if (error || !data?.signedUrl) throw new FinanceApiError("network");
  return data.signedUrl;
}

export const fetchAudit = async (
  f: { sellerId: string | null; from: string | null; to: string | null; action: string | null },
  after: Audit["next"],
): Promise<Audit> =>
  auditSchema.parse(
    await call("admin_finance_audit", {
      p_seller_id: f.sellerId,
      p_from: f.from,
      p_to: f.to,
      p_action: f.action,
      p_limit: 25,
      p_after: after,
    }),
  );

export const recordRemittance = (a: {
  sellerId: string;
  amountPaise: number;
  method: string;
  reference: string;
  receivedOn: string;
  note: string | null;
  key: string;
}) =>
  call("admin_record_cod_remittance", {
    p_seller_id: a.sellerId,
    p_amount_paise: a.amountPaise,
    p_method: a.method,
    p_reference: a.reference,
    p_received_on: a.receivedOn,
    p_note: a.note,
    p_idempotency_key: a.key,
  });
export const reconcileRemittance = (a: {
  id: string;
  confirmedPaise: number;
  note: string | null;
}) =>
  call("admin_reconcile_cod_remittance", {
    p_remittance_id: a.id,
    p_confirmed_paise: a.confirmedPaise,
    p_note: a.note,
  });
export const netReceivable = (sellerId: string, key: string) =>
  call("admin_net_receivable", { p_seller_id: sellerId, p_idempotency_key: key });

export const setRequirement = (a: {
  sellerId: string;
  requiredPaise: number | null;
  reason: string;
}) =>
  call("admin_set_deposit_requirement", {
    p_seller_id: a.sellerId,
    p_required_paise: a.requiredPaise,
    p_reason: a.reason,
  });
export const recordDeposit = (a: {
  sellerId: string;
  amountPaise: number;
  method: string;
  reference: string;
  receivedOn: string;
  note: string | null;
  key: string;
}) =>
  call("admin_record_deposit_received", {
    p_seller_id: a.sellerId,
    p_amount_paise: a.amountPaise,
    p_method: a.method,
    p_reference: a.reference,
    p_received_on: a.receivedOn,
    p_note: a.note,
    p_idempotency_key: a.key,
  });
export const proposeForfeit = (a: { sellerId: string; amountPaise: number; reason: string }) =>
  call("admin_propose_deposit_forfeit", {
    p_seller_id: a.sellerId,
    p_amount_paise: a.amountPaise,
    p_reason: a.reason,
  });
export const decideDeposit = (a: {
  id: string;
  decision: "approve" | "reject";
  note: string | null;
  utr: string | null;
  date: string | null;
}) =>
  call("admin_decide_deposit_request", {
    p_request_id: a.id,
    p_decision: a.decision,
    p_note: a.note,
    p_utr: a.utr,
    p_transfer_date: a.date,
  });
export const verifyBank = (a: {
  bankId: string;
  decision: "verify" | "reject";
  reason: string | null;
}) =>
  call("admin_verify_bank_account", {
    p_bank_account_id: a.bankId,
    p_decision: a.decision,
    p_reason: a.reason,
  });

export const fetchManualRefunds = async (): Promise<ManualRefunds> =>
  manualRefundsSchema.parse(await call("admin_manual_refunds", { p_limit: 100 }));
export const recordManualRefund = (a: { id: string; reference: string; note: string | null }) =>
  call("admin_manual_refund_record", {
    p_refund_id: a.id,
    p_reference: a.reference,
    p_note: a.note,
  });
export const confirmManualRefund = (id: string) =>
  call("admin_manual_refund_confirm", { p_refund_id: id });
export const releaseRefundFloat = (a: { id: string; reason: string }) =>
  call("admin_refund_release_float", { p_refund_id: a.id, p_reason: a.reason });

export const fetchPaymentsAlerts = async (): Promise<PaymentsAlerts> =>
  paymentsAlertsSchema.parse(await call("admin_payments_alerts"));
export const fetchPaymentsOverview = async (): Promise<PaymentsOverview> =>
  paymentsOverviewSchema.parse(await call("admin_payments_overview"));

export const fetchLinkedAccounts = async (
  state: string | null,
  after: LinkedAccounts["next"],
): Promise<LinkedAccounts> =>
  linkedAccountsSchema.parse(
    await call("admin_linked_accounts_list", { p_state: state, p_limit: 25, p_after: after }),
  );
export const retryLinkedAccount = (a: {
  sellerId: string;
  reason: string;
  version: number;
  confirmAbsent: boolean;
}) =>
  call("admin_linked_account_retry", {
    p_seller_id: a.sellerId,
    p_reason: a.reason,
    p_expected_version: a.version,
    p_confirm_absent: a.confirmAbsent,
  });
export const noteLinkedAccount = (a: {
  sellerId: string;
  note: string | null;
  markNeedsClarification: boolean;
  version: number;
}) =>
  call("admin_linked_account_note", {
    p_seller_id: a.sellerId,
    p_note: a.note,
    p_mark_needs_clarification: a.markNeedsClarification,
    p_expected_version: a.version,
  });
export const attachLinkedAccount = (a: {
  sellerId: string;
  paAccountId: string;
  reason: string;
  version: number;
}) =>
  call("admin_linked_account_attach", {
    p_seller_id: a.sellerId,
    p_pa_account_id: a.paAccountId,
    p_reason: a.reason,
    p_expected_version: a.version,
  });
export const retryTransferRelease = (a: { id: string; reason: string }) =>
  call("admin_transfer_retry_release", { p_transfer_id: a.id, p_reason: a.reason });
export const cancelTransfer = (a: { id: string; reason: string }) =>
  call("admin_transfer_cancel", { p_transfer_id: a.id, p_reason: a.reason });
export const acknowledgeTransfer = (a: { id: string; reason: string }) =>
  call("admin_transfer_ack", { p_transfer_id: a.id, p_reason: a.reason });

export const fetchGoLive = async (): Promise<GoLive> =>
  goLiveSchema.parse(await call("admin_payments_go_live_checks"));

export const fetchReconOverview = async (): Promise<ReconOverview> =>
  reconOverviewSchema.parse(await call("admin_recon_overview"));
export const fetchReconBreaks = async (
  status: string,
  severity: string | null,
  after: number | null,
): Promise<ReconBreaks> =>
  reconBreaksSchema.parse(
    await call("admin_recon_breaks", {
      p_status: status,
      p_severity: severity,
      p_limit: 25,
      p_after: after,
    }),
  );
export const fetchReconBreak = async (id: number): Promise<ReconBreakDetail> =>
  reconBreakDetailSchema.parse(await call("admin_recon_break_detail", { p_break_id: id }));
export const fetchReconMarks = async (ids: number[]) =>
  reconMarksSchema.parse(await call("admin_recon_break_marks", { p_ids: ids }));
export const noteReconBreak = (a: { id: number; kind: "note" | "ack"; body: string }) =>
  call("admin_recon_break_note", { p_break_id: a.id, p_kind: a.kind, p_body: a.body });

export const fetchDisputes = async (status: string): Promise<DisputeListItem[]> =>
  disputeListSchema.parse(await call("admin_dispute_list", { p_status: status }));
export const fetchDispute = async (id: string): Promise<DisputeDetail> =>
  disputeDetailSchema.parse(await call("admin_dispute_detail", { p_dispute_id: id }));
export const noteDispute = (a: {
  id: string;
  kind: "note" | "evidence" | "responded" | "decision";
  body: string;
  reference: string | null;
}) =>
  call("admin_dispute_note", {
    p_dispute_id: a.id,
    p_kind: a.kind,
    p_body: a.body,
    p_reference: a.reference,
  });
export const reviewDisputeDone = (a: { id: string; note: string }) =>
  call("admin_dispute_review_done", { p_dispute_id: a.id, p_note: a.note });

export const fetchDeadLetters = async (): Promise<DeadLetters> =>
  deadLettersSchema.parse(await call("admin_payments_dead_letters"));

export const fetchCodRefunds = async (
  status: string | null,
  after: CodRefunds["next"],
): Promise<CodRefunds> =>
  codRefundsSchema.parse(
    await call("admin_cod_refund_queue", { p_status: status, p_limit: 25, p_after: after }),
  );
export const decideCodRefund = (a: {
  returnId: string;
  decision: "approve" | "reject";
  reason: string | null;
  version: number;
}) =>
  call("admin_cod_refund_approve", {
    p_return_id: a.returnId,
    p_decision: a.decision,
    p_reason: a.reason,
    p_expected_version: a.version,
  });
export const startCodRefund = (returnId: string) =>
  call("admin_cod_refund_start", { p_return_id: returnId });
export const recordCodRefund = (a: {
  returnId: string;
  method: string;
  utr: string;
  date: string;
}) =>
  call("admin_cod_refund_record", {
    p_return_id: a.returnId,
    p_method: a.method,
    p_utr: a.utr,
    p_transfer_date: a.date,
  });
export const failCodRefund = (a: { returnId: string; reason: string }) =>
  call("admin_cod_refund_fail", { p_return_id: a.returnId, p_reason: a.reason });
