// Fixtures for GET /v1/settlements/recon/combined, built from the shape in Razorpay's reference page
// (https://razorpay.com/docs/api/settlements/fetch-all-recon/, read 2026-12). Every id is fake.
// [UNVERIFIED on a real account, plan Q19 / Q39]: the collection wrapper {entity, count, items}, `skip` paging, and whether `credit` is net of fee and tax.
// The fields below are the documented ones; `posted_at` and `credit_type` appear in the docs sample but are not documented, so they are NOT kept by the adapter.
export const reconPayment = (n = 1, over: Record<string, unknown> = {}) => ({
  entity_id: `pay_FAKE0000000000${n}`,
  type: "payment",
  debit: 0,
  credit: 49410,
  amount: 50000,
  currency: "INR",
  fee: 500,
  tax: 90,
  on_hold: false,
  settled: true,
  created_at: 1_765_000_000,
  settled_at: 1_765_100_000,
  settlement_id: "setl_FAKE000000001",
  description: "ignored free text",
  notes: { should: "not be kept" },
  payment_id: `pay_FAKE0000000000${n}`,
  settlement_utr: "UTRFAKE0000001",
  order_id: `order_FAKE0000000000${n}`,
  order_receipt: `pi0000000000000000000000000000000${n}`,
  method: "upi",
  card_network: "ignored",
  posted_at: 1_765_000_001,
  credit_type: "default",
  ...over,
});

export const reconRefund = (n = 1, over: Record<string, unknown> = {}) => ({
  entity_id: `rfnd_FAKE0000000000${n}`,
  type: "refund",
  debit: 10000,
  credit: 0,
  amount: 10000,
  currency: "INR",
  fee: 0,
  tax: 0,
  on_hold: false,
  settled: true,
  created_at: 1_765_050_000,
  settled_at: 1_765_100_000,
  settlement_id: "setl_FAKE000000001",
  payment_id: `pay_FAKE0000000000${n}`,
  settlement_utr: "UTRFAKE0000001",
  ...over,
});

export const reconPage = (items: unknown[]) => ({
  entity: "collection",
  count: items.length,
  items,
});
