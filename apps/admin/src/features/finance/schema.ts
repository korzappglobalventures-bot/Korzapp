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
  /** Money held for route transfers and how payouts run for this shop (0175); older databases leave them out. */
  held_paise: z.number().optional(),
  payout_mode: z.enum(["manual", "route"]).optional(),
});

/** One shop's security deposit (api.admin_seller_deposit, 0074). */
export const sellerDepositSchema = z.object({
  seller_id: z.string(),
  required_paise: z.number().nullable(),
  balance_paise: z.number(),
  outstanding_paise: z.number(),
  refundable_paise: z.number(),
  receivable_paise: z.number(),
  movements: z.array(
    z.object({
      id: z.union([z.number(), z.string()]),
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
      reason: z.string().nullable(),
      status: z.string(),
      decision_note: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
});
export type SellerDeposit = z.infer<typeof sellerDepositSchema>;

/** Every reconciliation run, newest first (api.admin_recon_runs, 0193). */
export const reconRunsSchema = z.array(
  z.object({
    id: z.number(),
    kind: z.string(),
    recon_date: z.string().nullable(),
    status: z.string(),
    started_at: z.string().nullable(),
    finished_at: z.string().nullable(),
    rows_seen: z.number().nullable(),
    rows_new: z.number().nullable(),
    rows_rejected: z.number().nullable(),
    error_code: z.string().nullable(),
  }),
);
export type ReconRuns = z.infer<typeof reconRunsSchema>;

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

const dispute = z.object({
  id: z.string(),
  pa_dispute_id: z.string(),
  status: z.enum(["open", "under_review", "won", "lost", "closed"]),
  phase: z.string().nullable(),
  amount_paise: z.number(),
  respond_by: z.string().nullable(),
  needs_review: z.boolean(),
  matched: z.boolean(),
  order_no: z.string().nullable(),
});

/** Everything unresolved in payments that no other screen shows a person (migration 0192). Read only. */
export const paymentsAlertsSchema = z.object({
  counts: z.object({
    refunds: z.number(),
    invariant_breaks: z.number(),
    kyc_decrypt_refusals: z.number(),
    disputes: z.number(),
    total: z.number(),
  }),
  alert_hours: z.number(),
  refunds: z.array(
    z.object({
      id: z.string(),
      state: z.enum(["manual", "awaiting_float"]),
      reason: z.string(),
      amount_paise: z.number(),
      since: z.string(),
      order_no: z.string().nullable(),
    }),
  ),
  invariant_breaks: z.array(
    z.object({
      id: z.number(),
      seller_id: z.string(),
      seller_name: z.string().nullable(),
      kind: z.string(),
      check_date: z.string(),
      payable_paise: z.number(),
      held_paise: z.number(),
      reserved_paise: z.number(),
      detected_at: z.string(),
    }),
  ),
  kyc_decrypt: z.object({ count: z.number(), last_at: z.string().nullable() }),
  disputes: z.array(
    dispute
      .pick({
        id: true,
        pa_dispute_id: true,
        status: true,
        phase: true,
        amount_paise: true,
        respond_by: true,
        needs_review: true,
        matched: true,
        order_no: true,
      })
      .extend({ near: z.boolean(), overdue: z.boolean() }),
  ),
});
export type PaymentsAlerts = z.infer<typeof paymentsAlertsSchema>;

/** One Route transfer on the desk (0202, admin_payments_overview). `attention` is a code the screen turns into words; the detail text is never shown raw. */
export const transferRow = z.object({
  id: z.string(),
  shipment_id: z.string(),
  order_no: z.string().nullable(),
  seller_id: z.string(),
  seller_name: z.string().nullable(),
  kind: z.enum(["order", "restore"]),
  state: z.string(),
  amount_paise: z.number(),
  topup_paise: z.number(),
  reversed_paise: z.number(),
  attention: z.string().nullable(),
  release_attempts: z.number(),
  age_days: z.number(),
  hold_alert: z.boolean(),
  eligible_at: z.string().nullable(),
  blockers: z.array(z.string()),
  can_cancel: z.boolean(),
  can_retry: z.boolean(),
});
export type TransferRow = z.infer<typeof transferRow>;

/** Held markers, disputes and Route transfers. `recon` is an extension point that stays {available:false}. */
export const paymentsOverviewSchema = z.object({
  held: z.object({
    total_paise: z.number(),
    count: z.number(),
    items: z.array(
      z.object({
        shipment_id: z.string(),
        order_no: z.string().nullable(),
        seller_id: z.string(),
        seller_name: z.string().nullable(),
        amount_paise: z.number(),
        state: z.string(),
        since: z.string(),
        age_days: z.number(),
      }),
    ),
  }),
  disputes: z.array(
    dispute.extend({
      reason_code: z.string().nullable(),
      amount_deducted_paise: z.number(),
      raised_at: z.string(),
      lost_posted: z.boolean(),
      lost_basis: z.enum(["delivered", "undelivered"]).nullable(),
    }),
  ),
  transfers: z.object({
    available: z.boolean(),
    open_count: z.number().optional(),
    attention_count: z.number().optional(),
    hold_alert_days: z.number().optional(),
    items: z.array(transferRow).optional(),
  }),
  recon: z.object({ available: z.boolean() }).passthrough(),
});
export type PaymentsOverview = z.infer<typeof paymentsOverviewSchema>;

const linkedState = z.enum([
  "not_created",
  "creating",
  "awaiting_bank",
  "needs_clarification",
  "under_review",
  "activated",
  "suspended",
  "rejected",
  "failed",
]);

/** Linked accounts of the payment partner (migration 0197, DBSCHEMA C-197). Codes and states only: no provider id, contact or bank value is ever returned. */
export const linkedAccountsSchema = z.object({
  route_in_force: z.boolean(),
  enabled: z.boolean(),
  counts: z.record(z.string(), z.number()),
  items: z.array(
    z.object({
      seller_id: z.string(),
      seller_name: z.string().nullable(),
      state: linkedState,
      reason: z.string().nullable(),
      requirements: z.array(z.object({ field: z.string(), code: z.string() })),
      staff_note: z.string().nullable(),
      attempts: z.number(),
      last_error_code: z.string().nullable(),
      has_account: z.boolean(),
      retry_requested: z.boolean(),
      version: z.number(),
      updated_at: z.string(),
      activated_at: z.string().nullable(),
      cooling_until: z.string().nullable(),
      has_verified_bank: z.boolean(),
    }),
  ),
  next: z.object({ updated_at: z.string(), seller_id: z.string() }).nullable(),
});
export type LinkedAccounts = z.infer<typeof linkedAccountsSchema>;
export type LinkedAccount = LinkedAccounts["items"][number];
export type LinkedState = z.infer<typeof linkedState>;

/** Go-live readiness (migration 0203, DBSCHEMA C-203): fixed gate list, states and plain reasons only. No secret, id or personal value is ever returned. */
export const goLiveSchema = z.object({
  generated_at: z.string(),
  summary: z.object({ pass: z.number(), fail: z.number(), not_checkable: z.number() }),
  gates: z.array(
    z.object({
      key: z.string(),
      state: z.enum(["pass", "fail", "not_checkable"]),
      reason: z.string(),
      step: z.string(),
    }),
  ),
});
export type GoLive = z.infer<typeof goLiveSchema>;
export type GoLiveGate = GoLive["gates"][number];

export const deadLettersSchema = z.object({ count: z.number(), oldest_at: z.string().nullable() });
export type DeadLetters = z.infer<typeof deadLettersSchema>;

// ---- 0204: the reconciliation break desk and the dispute response desk (docs/RAZORPAY-PLAN.md S6, S7; DBSCHEMA C-204) ----
export const reconOverviewSchema = z.object({
  open_by_severity: z.record(z.string(), z.number()),
  open_by_type: z.record(z.string(), z.number()),
  last_runs: z.array(
    z.object({
      kind: z.string(),
      recon_date: z.string().nullable(),
      status: z.string(),
      finished_at: z.string().nullable(),
      rows_seen: z.number().nullable(),
    }),
  ),
  awaiting_settlement: z.object({ payments: z.number(), amount_paise: z.number() }),
  pollers: z.array(
    z.object({
      name: z.string(),
      last_ok_at: z.string().nullable(),
      last_error_at: z.string().nullable(),
      consecutive_failures: z.number(),
    }),
  ),
});
export type ReconOverview = z.infer<typeof reconOverviewSchema>;

export const reconBreakSchema = z.object({
  id: z.number(),
  type: z.string(),
  severity: z.string(),
  status: z.string(),
  amount_paise: z.number().nullable(),
  expected_paise: z.number().nullable(),
  actual_paise: z.number().nullable(),
  subject_type: z.string(),
  subject_id: z.string(),
  suggested_fix: z.string(),
  first_seen_at: z.string(),
  last_seen_at: z.string(),
  seen_count: z.number(),
  cleared_at: z.string().nullable(),
});
export type ReconBreak = z.infer<typeof reconBreakSchema>;
export const reconBreaksSchema = z.object({
  items: z.array(reconBreakSchema),
  next_after: z.number().nullable(),
});
export type ReconBreaks = z.infer<typeof reconBreaksSchema>;

const noteRow = z.object({
  id: z.number(),
  kind: z.string(),
  body: z.string(),
  created_at: z.string(),
  by: z.string(),
  mine: z.boolean(),
  reference: z.string().nullable().optional(),
});
export const reconBreakDetailSchema = reconBreakSchema.extend({
  acked_by_me: z.boolean(),
  notes: z.array(noteRow),
});
export type ReconBreakDetail = z.infer<typeof reconBreakDetailSchema>;
export const reconMarksSchema = z.array(
  z.object({
    break_id: z.number(),
    notes: z.number(),
    acks: z.number(),
    last_note_at: z.string().nullable(),
  }),
);

export const disputeListSchema = z.array(
  z.object({
    id: z.string(),
    status: z.string(),
    phase: z.string().nullable(),
    reason_code: z.string().nullable(),
    amount_paise: z.number(),
    respond_by: z.string().nullable(),
    raised_at: z.string(),
    needs_review: z.boolean(),
    order_no: z.string().nullable(),
    note_count: z.number(),
    responded: z.boolean(),
    overdue: z.boolean(),
  }),
);
export type DisputeListItem = z.infer<typeof disputeListSchema>[number];

const proof = z
  .object({
    method: z.string(),
    code_verified: z.boolean(),
    photo_attached: z.boolean(),
    gps_verdict: z.string().nullable(),
    captured_at: z.string(),
  })
  .nullable();
export const disputeDetailSchema = z.object({
  dispute: z.object({
    id: z.string(),
    status: z.string(),
    phase: z.string().nullable(),
    reason_code: z.string().nullable(),
    amount_paise: z.number(),
    respond_by: z.string().nullable(),
    needs_review: z.boolean(),
    pa_dispute_id: z.string(),
  }),
  notes: z.array(noteRow),
  checklist: z.array(z.object({ code: z.string(), present: z.boolean() })),
  evidence: z
    .object({
      order: z.object({
        order_no: z.string(),
        status: z.string(),
        placed_at: z.string(),
        payment_method: z.string(),
        grand_total_paise: z.number(),
        ship_to_city: z.string().nullable(),
        ship_to_pincode: z.string().nullable(),
      }),
      payment: z
        .object({
          captured_at: z.string().nullable(),
          instrument: z.string().nullable(),
          amount_paise: z.number(),
        })
        .nullable(),
      items: z.array(
        z.object({
          title: z.string().nullable(),
          qty: z.number(),
          line_total_paise: z.number(),
          seller_name: z.string().nullable(),
        }),
      ),
      shipments: z.array(
        z.object({
          seller_name: z.string().nullable(),
          delivery_mode: z.string(),
          status: z.string(),
          delivered_at: z.string().nullable(),
          proof,
          invoice_number: z.string().nullable(),
        }),
      ),
      refunds: z.array(
        z.object({ amount_paise: z.number(), status: z.string(), reason: z.string() }),
      ),
    })
    .nullable(),
});
export type DisputeDetail = z.infer<typeof disputeDetailSchema>;

/** api.admin_finance_sellers (migration 0274): the shop picker's search for finance roles, without `sellers.view`. */
export const financeSellersSchema = z.object({
  items: z.array(
    z.object({ seller_id: z.string(), display_name: z.string(), city: z.string().nullable() }),
  ),
});
export type FinanceSellers = z.infer<typeof financeSellersSchema>;

/** Cash on delivery refunds (migration 0288, DBSCHEMA C-288): the staff queue. Only the kind, last four, IFSC and holder name of a destination: never the full value. */
export const codRefundStatus = z.enum([
  "awaiting_destination",
  "to_pay",
  "approved",
  "processing",
  "paid",
  "failed",
  "rejected",
]);
export const codRefundsSchema = z.object({
  counts: z.record(z.string(), z.number()),
  items: z.array(
    z.object({
      return_id: z.string(),
      short_code: z.string(),
      status: codRefundStatus,
      version: z.number(),
      created_at: z.string(),
      order_no: z.string().nullable(),
      seller_name: z.string().nullable(),
      amount_paise: z.number().nullable(),
      destination: z
        .object({
          kind: z.enum(["upi", "bank"]),
          last4: z.string(),
          ifsc: z.string().nullable().optional(),
          holder_name: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
      refund: z
        .object({
          approved_at: z.string().optional(),
          decision_reason: z.string().optional(),
          started_at: z.string().optional(),
          paid_at: z.string().optional(),
          method: z.string().optional(),
          utr: z.string().optional(),
          transfer_date: z.string().optional(),
          fail_reason: z.string().optional(),
          booked: z.boolean().optional(),
        })
        .nullable()
        .optional(),
    }),
  ),
  next: z.object({ created_at: z.string(), id: z.string() }).nullable(),
});
export type CodRefunds = z.infer<typeof codRefundsSchema>;
export type CodRefund = CodRefunds["items"][number];
export type CodRefundStatus = z.infer<typeof codRefundStatus>;
