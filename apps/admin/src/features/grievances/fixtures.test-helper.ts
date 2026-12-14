import { supabaseMock } from "../../test/supabase-mock";

export const G = "84000000-0000-7000-8000-000000000001";

export const queueItem = (over: Record<string, unknown> = {}) => ({
  id: G,
  grievance_no: "G-1001",
  status: "received",
  version: 0,
  against_type: "seller",
  source: "web_form",
  received_at: "2026-12-12T10:00:00Z",
  acknowledged_at: null,
  resolved_at: null,
  acknowledge_due_at: "2026-12-14T10:00:00Z",
  resolve_due_at: "2027-01-12T10:00:00Z",
  ack_overdue: false,
  resolve_overdue: false,
  assigned_to: null,
  ack_breached: false,
  resolve_breached: false,
  ...over,
});

export const detail = (over: Record<string, unknown> = {}, next?: unknown[]) => ({
  ...queueItem(),
  complainant_name: "Asha Test",
  complainant_contact: "+919999900101",
  registered: false,
  nch_reference: null,
  seller_name: "Demo Seller",
  order_no: null,
  description: "Parcel came open",
  copy_sent_at: null,
  resolution: null,
  handled_by: null,
  breaches: [],
  next: next ?? [
    { to: "acknowledged", requires_reason: false },
    { to: "escalated", requires_reason: true },
    { to: "rejected", requires_reason: true },
  ],
  trail: [],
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
