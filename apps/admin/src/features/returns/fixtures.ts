// Shapes copied from the bodies of api.admin_returns_queue and api.admin_return_detail (supabase/migrations/0121_returns_requests.sql; pickup, qc, refund and the two can_ flags from 0132).
export const RID = "c0121000-0000-7000-8000-000000000001";

export const queueItem = (n: number, over: Record<string, unknown> = {}) => ({
  return_id: `c0121000-0000-7000-8000-00000000000${n}`,
  short_code: `RT-00000${n}`,
  status: "return_requested",
  group: "needs_answer",
  created_at: `2026-12-1${n}T10:00:00Z`,
  order_no: `KZ-AAAAAAAAA${n}`,
  seller_name: `Shop ${n}`,
  item_count: n,
  has_fault: false,
  rejected_fault: false,
  refund_overdue: false,
  refund_due_at: null,
  ...over,
});

export const queuePage = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items,
  counts: { needs_answer: items.length, in_progress: 2 },
  overdue_count: null,
  next: null,
  ...over,
});

export const detail = (over: Record<string, unknown> = {}) => ({
  return_id: RID,
  short_code: "RT-000001",
  status: "return_requested",
  group: "needs_answer",
  created_at: "2026-12-11T10:00:00Z",
  order_no: "KZ-AAAAAAAAA1",
  payment_method: "cod",
  shipment_status: "delivered",
  delivery_mode: "SELF",
  delivered_at: "2026-12-09T10:00:00Z",
  seller_name: "Shop 1",
  customer_name: "Asha Rao",
  customer_phone_masked: "********01",
  customer_choice: "dropoff",
  pickup_by: null,
  customer_note: "The handle came off.",
  window_ends_at: "2026-12-16T10:00:00Z",
  decision_reason: null,
  can_decide: true,
  can_mark_picked_up: false,
  can_retry_refund: false,
  pickup: null,
  qc: null,
  refund: { state: "none" },
  lines: [
    {
      order_item_id: "d0000000-0000-7000-8000-000000000001",
      title: "Brass lamp",
      qty: 2,
      reason_code: "damaged",
      reason_kind: "fault",
      reason: { en: "Arrived damaged", hi: "टूटा हुआ आया" },
    },
  ],
  events: [
    { at: "2026-12-11T10:00:00Z", status: "return_requested", by: "customer", reason: null },
    { at: "2026-12-11T11:00:00Z", status: "pickup_rejected", by: "seller", reason: "Too late" },
    {
      at: "2026-12-11T12:00:00Z",
      status: "pickup_rejected",
      by: "staff",
      reason: "Staff note only",
    },
  ],
  photos: ["customers/u1/returns/p1.webp"],
  ...over,
});
