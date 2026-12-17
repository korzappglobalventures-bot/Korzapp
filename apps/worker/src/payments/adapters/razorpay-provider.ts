// Razorpay adapter (docs/RAZORPAY-PLAN.md S1). TEST keys only until slice S8; nothing here is called by production code paths yet:
// the worker registers it only when RAZORPAY_* settings are present AND pass guardKeyId (a live key is accepted only in production, see guardKeyId).
//
// Payload shapes: the official webhook pages (razorpay.com/docs/webhooks/payloads/payments, /refunds, /orders), read 2026-12-16.
// Anything not on those pages is marked [UNVERIFIED] and must be confirmed against a real Dashboard TEST webhook (plan Q35, Q40).
import {
  type CreateOrderInput,
  type CreateRefundInput,
  type DisputeEventName,
  type ParsedAccountEvent,
  type FoundRefund,
  type ParsedTransfer,
  type ParsedWebhook,
  type PaymentProvider,
  type ProviderPaymentStatus,
  type ProviderRefundStatus,
  type ReconPageInput,
  type ProviderTransfer,
  type ReconRow,
  type RefundFailureKind,
  type TransferOps,
  ProviderRefundError,
  ProviderTransferError,
  WebhookParseError,
} from "./provider.js";
import {
  RazorpayApiError,
  RazorpayConfigError,
  RazorpayHttp,
  type RazorpayClientOptions,
  assertPaise,
  sha256Hex,
  verifyRazorpaySignature,
  wireKey,
} from "./razorpay-http.js";

export const RAZORPAY_SIGNATURE_HEADER = "x-razorpay-signature";
export const RAZORPAY_EVENT_ID_HEADER = "x-razorpay-event-id";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

/** Razorpay sends notes as {} or []; only string values survive, capped, so nothing odd reaches the redacted payload. */
function cleanNotes(v: unknown): Record<string, string> {
  const o = obj(v);
  const out: Record<string, string> = {};
  if (!o) return out;
  for (const [k, val] of Object.entries(o).slice(0, 15)) {
    if (typeof val === "string") out[k.slice(0, 64)] = val.slice(0, 256);
  }
  return out;
}

const KIND: Record<string, ParsedWebhook["kind"]> = {
  "payment.captured": "captured",
  "order.paid": "captured", // second path to the same idempotent apply (plan D3)
  "payment.failed": "failed",
  "refund.created": "refund_created",
  "refund.processed": "refund_processed",
  "refund.failed": "refund_failed",
};

const DISPUTE_EVENTS: Record<string, DisputeEventName> = {
  "payment.dispute.created": "created",
  "payment.dispute.action_required": "action_required",
  "payment.dispute.under_review": "under_review",
  "payment.dispute.won": "won",
  "payment.dispute.lost": "lost",
  "payment.dispute.closed": "closed",
};
// [UNVERIFIED] event names and payload of the Route linked-account events (RAZORPAY-PLAN S4): payload.product.entity {id, account_id, activation_status,
// requirements[]} or payload.account.entity {id, status}. The first sandbox run must confirm both.
const ACCOUNT_EVENTS: Record<string, ParsedAccountEvent["toState"]> = {
  "product.route.under_review": "under_review",
  "product.route.needs_clarification": "needs_clarification",
  "product.route.activated": "activated",
  "product.route.suspended": "suspended",
  "product.route.rejected": "rejected",
  "account.under_review": "under_review",
  "account.needs_clarification": "needs_clarification",
  "account.activated": "activated",
  "account.suspended": "suspended",
  "account.rejected": "rejected",
};
const TRANSFER_EVENTS: ReadonlySet<string> = new Set([
  "transfer.processed",
  "transfer.failed",
  "transfer.settled",
]);

function toParsedTransfer(t: ProviderTransfer): ParsedTransfer {
  return {
    providerTransferId: t.paTransferId,
    korzaTransferId: t.notes["korza_transfer_id"] ?? null,
    status: t.status,
    settlementStatus: t.settlementStatus,
    onHold: t.onHold,
    amountPaise: t.amountPaise,
    amountReversedPaise: t.amountReversedPaise,
    recipient: t.recipient,
  };
}

const isoFromEpoch = (v: unknown): string | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v < 4_102_444_800
    ? new Date(v * 1000).toISOString()
    : null;

const isRefundKind = (k: ParsedWebhook["kind"]): boolean =>
  k === "refund_created" || k === "refund_processed" || k === "refund_failed";

/**
 * Maps a Razorpay 400 on the refund call to a reason (plan B6 item 7, G2). The texts come from the plan's reading of the refund pages: "Your account does
 * not have enough balance to carry out the refund operation" (confirmed in TEST mode when reproducible), the 6-month limit and the fully-refunded
 * answer are [UNVERIFIED] wording, so the match is loose and ONLY a 400 is ever classified. Anything else (401, 429, 5xx, network) is returned as null and
 * stays a plain error that the executor resolves by fetching first.
 */
export function classifyRefundError(err: unknown): RefundFailureKind | null {
  if (!(err instanceof RazorpayApiError) || err.status !== 400) return null;
  const d = (err.description ?? "").toLowerCase();
  if (/enough balance|insufficient (balance|funds)/.test(d)) return "insufficient_balance";
  if (/fully refunded|already (been )?(fully )?refunded|refund(ed)? already/.test(d))
    return "already_refunded";
  if (
    /(6|six) months?|older than|cannot be refunded|can't be refunded|not (eligible|allowed|available) for (a )?refund|not refundable|refund (is )?not (possible|allowed)/.test(
      d,
    )
  )
    return "not_refundable";
  return null;
}

/**
 * Maps a refusal of a transfer call (reversal or direct transfer) to a kind. Only a 400 is classified, and the wording is [UNVERIFIED] (the Route
 * reversal page was not read for an exact error text), so the match is loose: "balance" wording is insufficient_balance, every other 4xx is a plain
 * refusal. 429, 5xx and network failures stay plain errors: the caller treats them as an unknown outcome and fetches before anything else.
 */
export function classifyTransferError(err: unknown): ProviderTransferError | null {
  if (!(err instanceof RazorpayApiError)) return null;
  if (err.status < 400 || err.status >= 500 || err.status === 429 || err.status === 401)
    return null;
  const d = (err.description ?? "").toLowerCase();
  if (/balance|insufficient|not enough funds|negative/.test(d))
    return new ProviderTransferError("insufficient_balance", err.code);
  return new ProviderTransferError("refused", err.code);
}

/** A transfer entity as the provider sends it. [UNVERIFIED] field names: on_hold, settlement_status, amount_reversed, recipient_settlement_id, recipient. */
export function mapTransfer(v: unknown): ProviderTransfer | null {
  const o = obj(v);
  const id = str(o?.["id"]);
  if (!o || !id) return null;
  const num = (x: unknown): number =>
    typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : 0;
  return {
    paTransferId: id,
    status: str(o["status"]),
    settlementStatus: str(o["settlement_status"]),
    onHold: typeof o["on_hold"] === "boolean" ? o["on_hold"] : null,
    amountPaise: num(o["amount"]),
    amountReversedPaise: num(o["amount_reversed"]),
    recipient: str(o["recipient"]),
    recipientSettlementId: str(o["recipient_settlement_id"]),
    notes: cleanNotes(o["notes"]),
  };
}

export interface RazorpayProviderOptions extends Omit<
  RazorpayClientOptions,
  "keyId" | "keySecret"
> {
  keyId: string;
  keySecret: string;
  /** current first, then previous during a rotation (RAZORPAY_WEBHOOK_SECRETS). */
  webhookSecrets: readonly string[];
}

export class RazorpayProvider implements PaymentProvider {
  readonly name = "razorpay";
  private readonly http: RazorpayHttp;
  private readonly secrets: readonly string[];

  /** Route operations (RAZORPAY-PLAN S5). Endpoints are from the Route docs and are [UNVERIFIED] until the first test-mode day. */
  readonly transfers: TransferOps;

  constructor(opts: RazorpayProviderOptions) {
    const { webhookSecrets, ...client } = opts;
    this.http = new RazorpayHttp(client);
    this.secrets = webhookSecrets;
    const http = this.http;
    const need = (t: ProviderTransfer | null): ProviderTransfer => {
      if (!t) throw new RazorpayApiError(502, "BAD_RESPONSE", null, null, null, null, null);
      return t;
    };
    this.transfers = {
      async fetchTransfer(id) {
        try {
          return mapTransfer(
            await http.request<Json>("GET", `/v1/transfers/${encodeURIComponent(id)}`),
          );
        } catch (err) {
          if (err instanceof RazorpayApiError && err.status === 404) return null;
          throw err;
        }
      },
      async listPaymentTransfers(paymentId) {
        const r = await http.request<{ items?: unknown[] }>(
          "GET",
          `/v1/payments/${encodeURIComponent(paymentId)}/transfers`,
        );
        return (r.items ?? []).map(mapTransfer).filter((t): t is ProviderTransfer => t !== null);
      },
      async setTransferHold(id, onHold) {
        // PATCH sets a value: a repeat after a lost answer is harmless
        return need(
          mapTransfer(
            await http.request<Json>("PATCH", `/v1/transfers/${encodeURIComponent(id)}`, {
              body: { on_hold: onHold },
            }),
          ),
        );
      },
      async reverseTransfer(id, amountPaise) {
        const amount = assertPaise(amountPaise, "reversal amount");
        try {
          const r = await http.request<Json>(
            "POST",
            `/v1/transfers/${encodeURIComponent(id)}/reversals`,
            { body: { amount } },
          );
          return { paReversalId: str(r["id"]) };
        } catch (err) {
          const refused = classifyTransferError(err);
          if (refused) throw refused;
          throw err;
        }
      },
      async createDirectTransfer(input) {
        const amount = assertPaise(input.amountPaise, "transfer amount");
        if (input.wireKey.length < 10 || input.wireKey.length > 36)
          throw new RazorpayConfigError("transfer wire key must be 10 to 36 chars");
        try {
          return need(
            mapTransfer(
              await http.request<Json>("POST", "/v1/transfers", {
                body: {
                  account: input.linkedAccountId,
                  amount,
                  currency: "INR",
                  on_hold: input.onHold,
                  notes: input.notes,
                },
                headers: { "X-Transfer-Idempotency": input.wireKey },
              }),
            ),
          );
        } catch (err) {
          const refused = classifyTransferError(err);
          if (refused) throw refused;
          throw err;
        }
      },
    };
  }

  async createOrder(input: CreateOrderInput): Promise<{ providerOrderId: string }> {
    const amount = assertPaise(input.amountPaise);
    // receipt is the order's idempotency key (unique, max 40). Fallback keeps callers that only know the business key working.
    const receipt =
      input.receipt ??
      `pi${(await sha256Hex(input.idempotencyKey)).slice(0, 32)}${input.attemptNo ?? 1}`;
    if (receipt.length > 40) throw new RazorpayConfigError("receipt longer than 40 characters");
    const body: Json = { amount, currency: "INR", receipt, notes: input.notes ?? {} };
    if (input.transfers && input.transfers.length > 0) {
      body["transfers"] = input.transfers.map((t) => ({
        account: t.linkedAccountId,
        amount: assertPaise(t.amountPaise, "transfer amount"),
        currency: "INR",
        on_hold: t.onHold,
        ...(t.notes ? { notes: t.notes } : {}),
      }));
    }
    try {
      const o = await this.http.request<{ id?: unknown }>("POST", "/v1/orders", { body });
      const id = str(o.id);
      if (!id) throw new RazorpayApiError(502, "BAD_RESPONSE", null, null, null, null, null);
      return { providerOrderId: id };
    } catch (err) {
      // A duplicate receipt (lost response, crash before we stored the id) is recovered by looking the order up by receipt (plan D1).
      // [UNVERIFIED] the exact error text of a duplicate receipt is not on the pages read, so ANY 400 triggers the lookup; the order
      // is accepted only when receipt and amount both match.
      if (err instanceof RazorpayApiError && err.status === 400) {
        const found = await this.findOrderByReceipt(receipt);
        if (found && found.amount === amount) return { providerOrderId: found.id };
      }
      throw err;
    }
  }

  /** GET /v1/orders?receipt= (plan S-ORDERS-ALL). Null when none. */
  async findOrderByReceipt(receipt: string): Promise<{ id: string; amount: number } | null> {
    const r = await this.http.request<{ items?: unknown[] }>("GET", "/v1/orders", {
      query: { receipt, count: 5 },
    });
    for (const it of r.items ?? []) {
      const o = obj(it);
      if (o && o["receipt"] === receipt && str(o["id"]) && typeof o["amount"] === "number") {
        return { id: o["id"] as string, amount: o["amount"] };
      }
    }
    return null;
  }

  verifyWebhookSignature(
    rawBody: string,
    headers: Record<string, string | undefined>,
  ): Promise<boolean> {
    return verifyRazorpaySignature(rawBody, headers[RAZORPAY_SIGNATURE_HEADER], this.secrets);
  }

  parseWebhook(rawBody: string, headers: Record<string, string | undefined> = {}): ParsedWebhook {
    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      throw new WebhookParseError("body is not JSON");
    }
    const root = obj(json);
    const type = str(root?.["event"]);
    if (!root || !type || type.length > 100) throw new WebhookParseError("not a razorpay event");
    // The event id is a HEADER, not a body field (plan D2). No header = no safe dedupe key: refuse instead of guessing.
    const eventId = str(headers[RAZORPAY_EVENT_ID_HEADER]);
    if (!eventId || eventId.length > 200)
      throw new WebhookParseError("missing x-razorpay-event-id");
    const payload = obj(root["payload"]) ?? {};
    const pay = obj(obj(payload["payment"])?.["entity"]);
    const refund = obj(obj(payload["refund"])?.["entity"]);
    const order = obj(obj(payload["order"])?.["entity"]);
    const disputeEvent = DISPUTE_EVENTS[type];
    // [UNVERIFIED] payload.dispute.entity is read from the Disputes API object (id, payment_id, amount, amount_deducted, reason_code, respond_by,
    // status, phase, created_at); the webhook page itself was not read. payload.payment.entity is expected beside it and gives order_id.
    const disp = obj(obj(payload["dispute"])?.["entity"]);
    const accountTo = ACCOUNT_EVENTS[type];
    // [UNVERIFIED] event names transfer.processed / transfer.failed and payload.transfer.entity (Route webhooks page not read). The poller is the
    // source of truth, so a transfer event only prompts an early look and carries nothing the books trust blindly.
    const xfer = TRANSFER_EVENTS.has(type)
      ? mapTransfer(obj(payload["transfer"])?.["entity"])
      : null;
    const kind: ParsedWebhook["kind"] = disputeEvent
      ? "dispute"
      : accountTo
        ? "account"
        : xfer
          ? "transfer"
          : (KIND[type] ?? "other");

    const providerOrderId = str(pay?.["order_id"]) ?? str(order?.["id"]);
    const providerPaymentId =
      str(pay?.["id"]) ?? str(refund?.["payment_id"]) ?? str(disp?.["payment_id"]);
    const providerRefundId = str(refund?.["id"]);
    const rawAmount = (isRefundKind(kind) ? refund : pay)?.["amount"];
    const amountPaise =
      typeof rawAmount === "number" && Number.isSafeInteger(rawAmount) && rawAmount > 0
        ? rawAmount
        : null;
    const method = str(pay?.["method"]);
    const failureCode =
      str(pay?.["error_code"]) ?? (kind === "refund_failed" ? "refund_failed" : null);

    if (kind === "captured" && (!providerOrderId || !providerPaymentId || amountPaise === null)) {
      throw new WebhookParseError(`${type} needs order_id, payment id and amount`);
    }
    if (kind === "failed" && !providerOrderId)
      throw new WebhookParseError("payment.failed needs order_id");
    if (isRefundKind(kind) && !providerRefundId) {
      throw new WebhookParseError(`${type} needs a refund id`);
    }
    let dispute: ParsedWebhook["dispute"];
    if (kind === "dispute" && disputeEvent) {
      const did = str(disp?.["id"]);
      const dpay = str(disp?.["payment_id"]) ?? str(pay?.["id"]);
      const damt = disp?.["amount"];
      if (
        !did ||
        did.length > 200 ||
        !dpay ||
        typeof damt !== "number" ||
        !Number.isSafeInteger(damt) ||
        damt <= 0
      ) {
        throw new WebhookParseError(`${type} needs a dispute id, a payment id and an amount`);
      }
      const ded = disp?.["amount_deducted"];
      dispute = {
        event: disputeEvent,
        providerDisputeId: did,
        providerPaymentId: dpay,
        amountPaise: damt,
        amountDeductedPaise:
          typeof ded === "number" && Number.isSafeInteger(ded) && ded >= 0 ? ded : null,
        reasonCode: str(disp?.["reason_code"])?.slice(0, 100) ?? null,
        phase: str(disp?.["phase"])?.slice(0, 40) ?? null,
        respondBy: isoFromEpoch(disp?.["respond_by"]),
        raisedAt: isoFromEpoch(disp?.["created_at"]),
        eventAt: isoFromEpoch(root["created_at"]),
      };
    }
    let account: ParsedAccountEvent | undefined;
    const prod = obj(obj(payload["product"])?.["entity"]);
    const acct = obj(obj(payload["account"])?.["entity"]);
    if (kind === "account" && accountTo) {
      const aid = str(prod?.["account_id"]) ?? str(acct?.["id"]);
      if (!aid || !/^[A-Za-z0-9_]{3,64}$/.test(aid))
        throw new WebhookParseError(`${type} needs an account id`);
      const reqs: { field: string; code: string }[] = [];
      const list = prod?.["requirements"];
      if (Array.isArray(list)) {
        for (const x of list.slice(0, 20)) {
          const f = str(obj(x)?.["field_reference"]);
          const c = str(obj(x)?.["reason_code"]);
          if (f && c) reqs.push({ field: f.slice(0, 80), code: c.slice(0, 80) });
        }
      }
      account = {
        providerAccountId: aid,
        toState: accountTo,
        requirements: reqs,
        eventAt: isoFromEpoch(root["created_at"]),
      };
    }
    const receipt = str(refund?.["receipt"]) ?? str(order?.["receipt"]);
    // first non-empty of refund, order, payment notes (payment notes are not guaranteed to copy the order's, plan D2)
    const notes =
      [refund?.["notes"], order?.["notes"], pay?.["notes"]]
        .map(cleanNotes)
        .find((n) => Object.keys(n).length > 0) ?? {};

    // Redacted copy: ids, amount, status, method and error code only. Never email, contact, vpa, card, bank, wallet, acquirer data
    // (RULES: no PII or instrument in stored payloads).
    const redacted: Json = {
      event: type,
      event_id: eventId,
      created_at: typeof root["created_at"] === "number" ? root["created_at"] : null,
    };
    const rp: Json = {};
    if (pay) {
      for (const k of [
        "id",
        "amount",
        "currency",
        "status",
        "order_id",
        "method",
        "captured",
        "fee",
        "tax",
        "error_code",
        "error_source",
        "error_step",
        "error_reason",
      ]) {
        const v = pay[k];
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || v === null)
          rp[k] = v;
      }
      redacted["payment"] = rp;
    }
    if (refund) {
      const rr: Json = {};
      for (const k of [
        "id",
        "payment_id",
        "amount",
        "currency",
        "status",
        "receipt",
        "speed_processed",
        "speed_requested",
      ]) {
        const v = refund[k];
        if (typeof v === "string" || typeof v === "number" || v === null) rr[k] = v;
      }
      rr["notes"] = cleanNotes(refund["notes"]);
      redacted["refund"] = rr;
    }
    if (disp) {
      const rd: Json = {};
      for (const k of [
        "id",
        "payment_id",
        "amount",
        "amount_deducted",
        "currency",
        "reason_code",
        "respond_by",
        "status",
        "phase",
        "created_at",
      ]) {
        const v = disp[k];
        if (typeof v === "string" || typeof v === "number" || v === null) rd[k] = v;
      }
      redacted["dispute"] = rd; // the evidence object (document ids, free text) is deliberately not copied
    }
    if (order) {
      const ro: Json = {};
      for (const k of [
        "id",
        "amount",
        "amount_paid",
        "amount_due",
        "currency",
        "receipt",
        "status",
        "attempts",
      ]) {
        const v = order[k];
        if (typeof v === "string" || typeof v === "number" || v === null) ro[k] = v;
      }
      ro["notes"] = cleanNotes(order["notes"]);
      redacted["order"] = ro;
    }
    if (xfer) {
      redacted["transfer"] = {
        id: xfer.paTransferId,
        status: xfer.status,
        settlement_status: xfer.settlementStatus,
        on_hold: xfer.onHold,
        amount: xfer.amountPaise,
        amount_reversed: xfer.amountReversedPaise,
      };
    }

    if (account) {
      // ids, the state and requirement codes only: no email, phone, name, PAN or bank value is copied (RULES: no PII in stored payloads)
      redacted["account"] = {
        id: account.providerAccountId,
        state: account.toState,
        requirements: account.requirements,
      };
    }
    return {
      eventId,
      eventType: type,
      kind,
      providerOrderId,
      providerPaymentId,
      receipt,
      notes,
      amountPaise,
      method,
      failureCode,
      providerRefundId,
      ...(dispute ? { dispute } : {}),
      ...(account ? { account } : {}),
      ...(xfer ? { transfer: toParsedTransfer(xfer) } : {}),
      redactedPayload: redacted,
    };
  }

  async fetchPaymentStatus(providerOrderId: string): Promise<ProviderPaymentStatus> {
    let r: { items?: unknown[] };
    try {
      r = await this.http.request<{ items?: unknown[] }>(
        "GET",
        `/v1/orders/${encodeURIComponent(providerOrderId)}/payments`,
      );
    } catch (err) {
      if (err instanceof RazorpayApiError && err.status === 404) return { status: "NOT_FOUND" };
      throw err;
    }
    const items = (r.items ?? []).map(obj).filter((x): x is Json => x !== null);
    const captured = items.find((p) => p["status"] === "captured");
    if (captured) {
      const id = str(captured["id"]);
      const amount = captured["amount"];
      if (id && typeof amount === "number") {
        return {
          status: "SUCCESS",
          providerPaymentId: id,
          amountPaise: amount,
          method: str(captured["method"]),
        };
      }
    }
    // an authorized (not yet captured) or refunded-looking attempt keeps the order open; only when EVERY attempt failed is it FAILED
    if (items.length > 0 && items.every((p) => p["status"] === "failed")) {
      const last = items[0] as Json; // [UNVERIFIED] list order (newest first assumed); only the code of one failure is used
      return {
        status: "FAILED",
        providerPaymentId: str(last["id"]),
        failureCode: str(last["error_code"]),
      };
    }
    return { status: "PENDING" };
  }

  async createRefund(
    input: CreateRefundInput,
  ): Promise<{ paRefundId: string } & ProviderRefundStatus> {
    const amount = assertPaise(input.amountPaise, "refund amount");
    const key = input.wireKey ?? (await wireKey("rf", input.refundKey));
    if (key.length < 10 || key.length > 36)
      throw new RazorpayConfigError("refund wire key must be 10 to 36 chars");
    const body: Json = {
      amount,
      receipt: input.receipt ?? key,
      notes: input.notes ?? {},
      ...(input.speed ? { speed: input.speed } : {}),
    };
    let r: Json;
    try {
      r = await this.http.request<Json>(
        "POST",
        `/v1/payments/${encodeURIComponent(input.providerPaymentId)}/refund`,
        {
          body,
          headers: { "X-Refund-Idempotency": key },
        },
      );
    } catch (err) {
      const kind = classifyRefundError(err);
      if (kind)
        throw new ProviderRefundError(kind, err instanceof RazorpayApiError ? err.code : null);
      throw err;
    }
    const id = str(r["id"]);
    if (!id) throw new RazorpayApiError(502, "BAD_RESPONSE", null, null, null, null, null);
    return { paRefundId: id, ...mapRefundStatus(r) };
  }

  /**
   * GET /v1/payments/{id}/refunds, then the refund that carries OUR receipt (the wire key) or notes.korza_refund_id. Resolves an unknown outcome of
   * createRefund by fetching (plan D1). A payment has few refunds; the first 100 are read.
   */
  async findRefund(input: {
    providerPaymentId: string;
    receipt: string;
    korzaRefundId: string;
  }): Promise<FoundRefund | null> {
    const r = await this.http.request<{ items?: unknown[] }>(
      "GET",
      `/v1/payments/${encodeURIComponent(input.providerPaymentId)}/refunds`,
      { query: { count: 100 } },
    );
    for (const it of r.items ?? []) {
      const o = obj(it);
      const id = str(o?.["id"]);
      if (!o || !id) continue;
      if (
        str(o["receipt"]) === input.receipt ||
        cleanNotes(o["notes"])["korza_refund_id"] === input.korzaRefundId
      ) {
        return { paRefundId: id, ...mapRefundStatus(o) };
      }
    }
    return null;
  }

  /**
   * GET /v1/settlements/recon/combined?year&month&day&count&skip. Read only, no idempotency needed. [UNVERIFIED] on a real account: the collection wrapper
   * ({"entity":"collection","count":n,"items":[...]}) and whether `skip` pages a day that has more than `count` rows; both are the documented shape and the
   * first test-mode day must confirm them (plan Q19, Q39).
   */
  async fetchReconPage(q: ReconPageInput): Promise<{ items: ReconRow[] }> {
    if (
      !Number.isInteger(q.year) ||
      !Number.isInteger(q.month) ||
      !Number.isInteger(q.day) ||
      q.month < 1 ||
      q.month > 12 ||
      q.day < 1 ||
      q.day > 31 ||
      !Number.isInteger(q.count) ||
      q.count < 1 ||
      q.count > 1000 ||
      !Number.isInteger(q.skip) ||
      q.skip < 0
    ) {
      throw new RazorpayConfigError("bad recon page request");
    }
    const r = await this.http.request<{ items?: unknown }>(
      "GET",
      "/v1/settlements/recon/combined",
      { query: { year: q.year, month: q.month, day: q.day, count: q.count, skip: q.skip } },
    );
    if (!Array.isArray(r.items))
      throw new RazorpayApiError(502, "BAD_RESPONSE", null, null, null, null, null);
    return { items: r.items.map(compactReconItem) };
  }

  async fetchRefundStatus(paRefundId: string): Promise<ProviderRefundStatus> {
    const r = await this.http.request<Json>("GET", `/v1/refunds/${encodeURIComponent(paRefundId)}`);
    return mapRefundStatus(r);
  }
}

/** The report fields the books read (plan D4; razorpay.com/docs/api/settlements/fetch-recon). Notes, card data and everything else are dropped here. */
const RECON_FIELDS = [
  "type",
  "entity_id",
  "debit",
  "credit",
  "amount",
  "currency",
  "fee",
  "tax",
  "on_hold",
  "settled",
  "created_at",
  "settled_at",
  "settlement_id",
  "payment_id",
  "settlement_utr",
  "order_id",
  "order_receipt",
  "method",
  "dispute_id",
] as const;

/** A row that is not an object becomes {} on purpose: the database rejects it and records a finding, instead of the row vanishing here. */
export function compactReconItem(v: unknown): ReconRow {
  const o = obj(v);
  const out: ReconRow = {};
  if (!o) return out;
  for (const k of RECON_FIELDS) {
    const x = o[k];
    if (typeof x === "string" || typeof x === "number" || typeof x === "boolean" || x === null) {
      out[k] = x;
    }
  }
  return out;
}

function mapRefundStatus(r: Json): ProviderRefundStatus {
  const s = r["status"];
  if (s === "processed") return { status: "processed" };
  if (s === "failed") return { status: "failed", failureCode: "refund_failed" };
  return { status: "pending" }; // "pending" and anything unknown stay open; the poller asks again
}
