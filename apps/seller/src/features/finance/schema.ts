import { z } from "zod";

const bank = z.object({ id: z.string(), holder: z.string(), ifsc: z.string(), last4: z.string() });

/** api.seller_finance_summary (migration 0073). The bank account number never arrives, only its last four digits. */
export const summarySchema = z.object({
  seller_id: z.string(),
  payable_paise: z.number(),
  receivable_paise: z.number(),
  reserved_paise: z.number(),
  available_paise: z.number(),
  /** 0175: money held for a seller paid through linked-account transfers; absent before that migration. */
  held_paise: z.number().optional(),
  /** 0175: "manual" (bank transfer after approval) or "route" (paid through Razorpay); absent means manual. */
  payout_mode: z.enum(["manual", "route"]).optional(),
  in_progress_prepaid_net_paise: z.number(),
  bank: bank.nullable(),
  bank_pending: bank.extend({ status: z.string() }).nullable().optional(),
  open_request: z
    .object({
      id: z.string(),
      amount_paise: z.number(),
      status: z.string(),
      requested_at: z.string(),
    })
    .nullable(),
});

const cursorLine = z.object({ line_id: z.number() });
export const statementSchema = z.object({
  items: z.array(
    z.object({
      line_id: z.number(),
      direction: z.enum(["D", "C"]),
      amount_paise: z.number(),
      account: z.string(),
      kind: z.string(),
      status: z.string(),
      at: z.string(),
      source_type: z.string().nullable(),
      order_no: z.string().nullable(),
      reference: z.string().nullable(),
    }),
  ),
  next: cursorLine.nullable(),
});

const cursorReq = z.object({ requested_at: z.string(), id: z.string() });
export const requestsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      amount_paise: z.number(),
      status: z.string(),
      requested_at: z.string(),
      reviewed_at: z.string().nullable(),
      decision_reason: z.string().nullable(),
      payout: z
        .object({ method: z.string(), utr: z.string(), transfer_date: z.string() })
        .nullable(),
    }),
  ),
  next: cursorReq.nullable(),
});

export const codSchema = z.object({
  seller_id: z.string(),
  totals: z.object({
    delivered_shipments: z.number(),
    collected_paise: z.number(),
    owed_paise: z.number(),
    outstanding_paise: z.number(),
  }),
  remitted_paise: z.number(),
  reconciled_paise: z.number(),
  discrepancy_paise: z.number(),
  receivables: z.array(
    z.object({
      shipment_id: z.string(),
      order_no: z.string(),
      collected_paise: z.number(),
      owed_paise: z.number(),
      outstanding_paise: z.number(),
      status: z.string(),
      since: z.string(),
    }),
  ),
  remittances: z.array(
    z.object({
      id: z.string(),
      amount_paise: z.number(),
      method: z.string(),
      reference: z.string(),
      received_on: z.string(),
      status: z.string(),
    }),
  ),
});

/** api.seller_deposit (migration 0074). */
export const depositSchema = z.object({
  seller_id: z.string(),
  required_paise: z.number().nullable(),
  balance_paise: z.number(),
  outstanding_paise: z.number(),
  refundable_paise: z.number(),
  receivable_paise: z.number(),
  movements: z.array(
    z.object({
      id: z.number(),
      kind: z.string(),
      amount_paise: z.number(),
      method: z.string().nullable(),
      reference: z.string().nullable(),
      transfer_date: z.string().nullable(),
      reason: z.string().nullable(),
      at: z.string(),
    }),
  ),
  requests: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      amount_paise: z.number(),
      reason: z.string(),
      status: z.string(),
      decision_note: z.string().nullable(),
      created_at: z.string(),
      version: z.number(),
    }),
  ),
});

/** api.seller_finance_activity (migration 0080): the shop's finance audit rows, newest first. No actor id, no staff reason. */
export const activitySchema = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      at: z.string(),
      action: z.string(),
      actor_role: z.string().nullable(),
      detail: z.record(z.string(), z.unknown()).default({}),
    }),
  ),
  next: z.object({ at: z.string(), id: z.number() }).nullable(),
});

export type Activity = z.infer<typeof activitySchema>;
export type Summary = z.infer<typeof summarySchema>;
export type Statement = z.infer<typeof statementSchema>;
export type Requests = z.infer<typeof requestsSchema>;
export type CodAccount = z.infer<typeof codSchema>;
export type Deposit = z.infer<typeof depositSchema>;

/** api.seller_linked_account_notice (migration 0197). Codes and states only: never a provider id or a bank value. */
export const linkedNoticeSchema = z.discriminatedUnion("applies", [
  z.object({ applies: z.literal(false) }),
  z.object({
    applies: z.literal(true),
    state: z.string(),
    reason: z.string().nullable(),
    requirements: z.array(z.object({ field: z.string(), code: z.string() })),
    note: z.string().nullable(),
    prepaid_available: z.boolean(),
    cooling_until: z.string().nullable(),
  }),
]);
export type LinkedNotice = z.infer<typeof linkedNoticeSchema>;
