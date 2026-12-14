import { supabaseMock } from "../../test/supabase-mock";

export const S1 = "73000000-0000-7000-8000-000000000001";

export const queueItem = (over: Record<string, unknown> = {}) => ({
  shipment_id: S1,
  order_id: "73000000-0000-7000-8000-00000000d001",
  order_no: "KZ-100037",
  seller_id: "73000000-0000-7000-8000-00000000e001",
  seller_name: "Demo Seller",
  delivery_mode: "SELF",
  status: "delivery_failed",
  kind: "delivery_failed",
  opened_at: "2026-12-12T10:00:00Z",
  reason: "Customer not at home",
  retry_count: 1,
  otp_attempts: null,
  otp_max_attempts: null,
  locked_until: null,
  ...over,
});

export const detail = (over: Record<string, unknown> = {}) => ({
  ...queueItem(),
  code: {
    kind: "delivery_otp",
    attempts: 0,
    max_attempts: 5,
    locked_until: null,
    verified_at: null,
  },
  proof: null,
  timeline: [
    {
      from: "packed",
      to: "out_for_delivery",
      at: "2026-12-12T08:00:00Z",
      actor_role: "seller",
      reason: null,
    },
    {
      from: "out_for_delivery",
      to: "delivery_failed",
      at: "2026-12-12T10:00:00Z",
      actor_role: "seller",
      reason: "Customer not at home",
    },
  ],
  next: ["retry"],
  ...over,
});

type Handler = (args: Record<string, unknown>) => unknown;
/** Answers the named RPCs; an Error return becomes a PostgREST-style error. */
export function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h((args ?? {}) as Record<string, unknown>);
    return out instanceof Error
      ? { data: null, error: { message: out.message } }
      : { data: out, error: null };
  });
}

export const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);
