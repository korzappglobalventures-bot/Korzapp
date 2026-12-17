import { z } from "zod";

const bank = z.object({ holder: z.string(), ifsc: z.string(), last4: z.string() });

export const queueSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      seller_id: z.string(),
      seller_name: z.string().nullable(),
      amount_paise: z.number(),
      status: z.string(),
      requested_at: z.string(),
      reviewed_at: z.string().nullable(),
      decision_reason: z.string().nullable(),
      version: z.number(),
      bank: bank.nullable(),
      payable_paise: z.number(),
      bank_change_pending: z.boolean().optional(),
      payout: z
        .object({
          method: z.string(),
          utr: z.string(),
          transfer_date: z.string(),
          has_proof: z.boolean(),
          proof_path: z.string().nullable().optional(),
        })
        .nullable(),
    }),
  ),
  next: z.object({ requested_at: z.string(), id: z.string() }).nullable(),
});

export const codAccountsSchema = z.object({
  sellers: z.array(
    z.object({
      seller_id: z.string(),
      seller_name: z.string().nullable(),
      outstanding_paise: z.number(),
      owed_paise: z.number(),
      open_receivables: z.number(),
      payable_paise: z.number(),
      oldest_since: z.string(),
    }),
  ),
  unreconciled: z.array(
    z.object({
      id: z.string(),
      seller_id: z.string(),
      seller_name: z.string().nullable(),
      amount_paise: z.number(),
      method: z.string(),
      reference: z.string(),
      received_on: z.string(),
      status: z.string(),
      recorded_by_me: z.boolean(),
      reconcile_note: z.string().nullable(),
    }),
  ),
});

export const depositQueueSchema = z.object({
  pending: z.array(
    z.object({
      id: z.string(),
      seller_id: z.string(),
      seller_name: z.string().nullable(),
      kind: z.string(),
      amount_paise: z.number(),
      reason: z.string(),
      created_at: z.string(),
      version: z.number(),
      proposed_by_me: z.boolean(),
    }),
  ),
  sellers: z.array(
    z.object({
      seller_id: z.string(),
      seller_name: z.string().nullable(),
      required_paise: z.number().nullable(),
      balance_paise: z.number(),
      outstanding_paise: z.number(),
    }),
  ),
});

/** admin_seller_finance: the seller's own numbers, with the bank account that waits for verification. */
export const sellerFinanceSchema = z.object({
  seller_id: z.string(),
  payable_paise: z.number(),
  receivable_paise: z.number(),
  reserved_paise: z.number(),
  available_paise: z.number(),
  bank: bank.extend({ id: z.string() }).nullable(),
  bank_pending: bank.extend({ id: z.string(), status: z.string() }).nullable().optional(),
});

export const auditSchema = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      at: z.string(),
      action: z.string(),
      actor_role: z.string().nullable(),
      actor: z.string().nullable(),
      seller_id: z.string().nullable(),
      seller_name: z.string().nullable(),
      reason: z.string().nullable(),
      detail: z.record(z.string(), z.unknown()).default({}),
    }),
  ),
  next: z.object({ at: z.string(), id: z.number() }).nullable(),
  from: z.string(),
  to: z.string(),
});

export type Audit = z.infer<typeof auditSchema>;
export type Queue = z.infer<typeof queueSchema>;
export type QueueItem = Queue["items"][number];
export type CodAccounts = z.infer<typeof codAccountsSchema>;
export type DepositQueue = z.infer<typeof depositQueueSchema>;
export type SellerFinance = z.infer<typeof sellerFinanceSchema>;

export const manualRefundsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      state: z.enum(["manual", "awaiting_float"]),
      reason: z.string(),
      amount_paise: z.number(),
      initiated_at: z.string(),
      since: z.string(),
      code: z.string().nullable(),
      provider: z.string(),
      provider_payment_id: z.string().nullable(),
      order_no: z.string().nullable(),
      reference: z.string().nullable(),
      recorded_at: z.string().nullable(),
      recorded_by_me: z.boolean(),
      version: z.number(),
    }),
  ),
});
export type ManualRefunds = z.infer<typeof manualRefundsSchema>;
export type ManualRefund = ManualRefunds["items"][number];
