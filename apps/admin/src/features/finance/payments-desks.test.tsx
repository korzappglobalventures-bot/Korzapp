import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const brk = (over: Record<string, unknown> = {}) => ({
  id: 7,
  type: "unknown_payment",
  severity: "critical",
  status: "open",
  amount_paise: 25000,
  expected_paise: null,
  actual_paise: null,
  subject_type: "payment",
  subject_id: "pay_ABC123",
  suggested_fix: "Look the payment up in the partner dashboard",
  first_seen_at: "2026-12-17T10:00:00Z",
  last_seen_at: "2026-12-17T12:00:00Z",
  seen_count: 3,
  cleared_at: null,
  ...over,
});
const overview = {
  open_by_severity: { critical: 1 },
  open_by_type: { unknown_payment: 1 },
  last_runs: [
    {
      kind: "daily",
      recon_date: "2026-12-16",
      status: "ok",
      finished_at: "2026-12-17T01:00:00Z",
      rows_seen: 10,
    },
  ],
  awaiting_settlement: { payments: 2, amount_paise: 50000 },
  pollers: [],
};
const DID = "d0000000-0000-7000-8000-000000000001";
const dispute = (over: Record<string, unknown> = {}) => ({
  id: DID,
  status: "open",
  phase: "chargeback",
  reason_code: null,
  amount_paise: 50000,
  respond_by: "2026-12-20T10:00:00Z",
  raised_at: "2026-12-16T10:00:00Z",
  needs_review: false,
  order_no: "KZ-1001",
  note_count: 0,
  responded: false,
  overdue: false,
  ...over,
});
const detail = {
  dispute: {
    id: DID,
    status: "open",
    phase: "chargeback",
    reason_code: null,
    amount_paise: 50000,
    respond_by: "2026-12-20T10:00:00Z",
    needs_review: false,
    pa_dispute_id: "dsp_1",
  },
  notes: [],
  checklist: [
    { code: "order_matched", present: true },
    { code: "delivery_photo", present: false },
  ],
  evidence: {
    order: {
      order_no: "KZ-1001",
      status: "confirmed",
      placed_at: "2026-12-10T10:00:00Z",
      payment_method: "prepaid",
      grand_total_paise: 50000,
      ship_to_city: "Jaipur",
      ship_to_pincode: "302021",
    },
    payment: { captured_at: "2026-12-10T10:05:00Z", instrument: "upi", amount_paise: 50000 },
    items: [{ title: "Clay lamp", qty: 1, line_total_paise: 50000, seller_name: "Asha Crafts" }],
    shipments: [
      {
        seller_name: "Asha Crafts",
        delivery_mode: "SELF",
        status: "delivered",
        delivered_at: "2026-12-12T10:00:00Z",
        proof: {
          method: "otp",
          code_verified: true,
          photo_attached: false,
          gps_verdict: "within",
          captured_at: "2026-12-12T10:00:00Z",
        },
        invoice_number: null,
      },
    ],
    refunds: [],
  },
};

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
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
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);
const base = { admin_settlement_queue: () => ({ items: [], next: null }) };

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

async function openTab(name: string) {
  const user = userEvent.setup();
  renderApp("/finance");
  await user.click(await screen.findByRole("tab", { name }));
  return user;
}

describe("admin finance: reconciliation tab", () => {
  const reconHandlers = {
    ...base,
    admin_recon_overview: () => overview,
    admin_recon_breaks: () => ({ items: [brk()], next_after: null }),
    admin_recon_break_marks: () => [{ break_id: 7, notes: 1, acks: 2, last_note_at: null }],
    admin_recon_break_detail: () => ({
      ...brk(),
      acked_by_me: false,
      notes: [
        {
          id: 1,
          kind: "note",
          body: "Asked the bank",
          created_at: "2026-12-17T11:00:00Z",
          by: "Maker",
          mine: false,
        },
      ],
    }),
  };
  it("lists a finding in plain words with the counts of notes and people", async () => {
    serve(reconHandlers);
    await openTab("Reconciliation");
    expect(await screen.findByText("Payment we do not know")).toBeTruthy();
    expect(screen.getByText("pay_ABC123")).toBeTruthy();
    expect(await screen.findByText("1 notes, 2 people looking")).toBeTruthy();
    expect(
      screen.getByText(/2 captured payments not in a settlement report yet \(₹\s?500/),
    ).toBeTruthy();
  });
  it("opens a finding, shows its notes and sends an acknowledgement", async () => {
    serve({ ...reconHandlers, admin_recon_break_note: () => ({ id: 2, duplicate: false }) });
    const user = await openTab("Reconciliation");
    await user.click(await screen.findByRole("button", { name: "Show details" }));
    expect(await screen.findByText("Asked the bank")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "I am looking at it" }));
    await user.type(
      screen.getByLabelText(/What are you doing about it/),
      "Checking with the bank today",
    );
    await user.click(screen.getAllByRole("button", { name: "I am looking at it" }).at(-1)!);
    await waitFor(() => expect(calls("admin_recon_break_note")).toHaveLength(1));
    expect(calls("admin_recon_break_note")[0]![1]).toEqual({
      p_break_id: 7,
      p_kind: "ack",
      p_body: "Checking with the bank today",
    });
  });
  it("shows no way to close a finding", async () => {
    serve(reconHandlers);
    const user = await openTab("Reconciliation");
    await user.click(await screen.findByRole("button", { name: "Show details" }));
    await screen.findByText("Asked the bank");
    const finding = within(document.querySelector("article")!);
    expect(finding.queryByRole("button", { name: /clear|close|resolve|accept/i })).toBeNull();
  });
  it("says so when nothing is found", async () => {
    serve({
      ...reconHandlers,
      admin_recon_breaks: () => ({ items: [], next_after: null }),
      admin_recon_break_marks: () => [],
    });
    await openTab("Reconciliation");
    expect(await screen.findByText("Nothing found.")).toBeTruthy();
  });
});

describe("admin finance: dispute desk", () => {
  const handlers = {
    ...base,
    admin_dispute_list: () => [dispute()],
    admin_dispute_detail: () => detail,
  };
  it("shows the checklist and the order facts but never a name or street", async () => {
    serve(handlers);
    const user = await openTab("Disputes");
    expect(await screen.findByText("KZ-1001")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show details" }));
    expect(await screen.findByText("The dispute is matched to an order")).toBeTruthy();
    expect(screen.getByText("A delivery photo is attached")).toBeTruthy();
    expect(screen.getByText(/Delivery area: Jaipur 302021/)).toBeTruthy();
    expect(screen.getByText(/Clay lamp × 1 · ₹\s?500.* · Asha Crafts/)).toBeTruthy();
  });
  it("records that an answer was given, with its reference", async () => {
    serve({ ...handlers, admin_dispute_note: () => ({ id: 1 }) });
    const user = await openTab("Disputes");
    await user.click(await screen.findByRole("button", { name: "Show details" }));
    await user.click(await screen.findByRole("button", { name: "Add a note" }));
    await user.selectOptions(screen.getByLabelText("Kind of note"), "responded");
    await user.type(screen.getByLabelText(/^Reference/), "case-123");
    await user.type(
      screen.getByLabelText(/What did you send in the dashboard/),
      "Sent proof of delivery",
    );
    await user.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(calls("admin_dispute_note")).toHaveLength(1));
    expect(calls("admin_dispute_note")[0]![1]).toEqual({
      p_dispute_id: DID,
      p_kind: "responded",
      p_body: "Sent proof of delivery",
      p_reference: "case-123",
    });
  });
  it("offers the review button only for a flagged dispute", async () => {
    serve({
      ...handlers,
      admin_dispute_list: () => [dispute({ needs_review: true })],
      admin_dispute_detail: () => ({
        ...detail,
        dispute: { ...detail.dispute, needs_review: true },
      }),
    });
    const user = await openTab("Disputes");
    await user.click(await screen.findByRole("button", { name: "Show details" }));
    expect(await screen.findByRole("button", { name: "Mark as looked at" })).toBeTruthy();
  });
  it("says so when there are none", async () => {
    serve({ ...base, admin_dispute_list: () => [] });
    await openTab("Disputes");
    expect(await screen.findByText("No disputes here.")).toBeTruthy();
  });
});

describe("admin finance: unreadable partner messages (migration 0205)", () => {
  const alerts = {
    counts: { total: 0, refunds: 0, disputes: 0, invariant_breaks: 0, kyc_decrypt_refusals: 0 },
    alert_hours: 72,
    refunds: [],
    disputes: [],
    invariant_breaks: [],
    kyc_decrypt: { count: 0, last_at: null },
  };
  it("warns when messages were set aside", async () => {
    serve({
      ...base,
      admin_payments_alerts: () => alerts,
      admin_payments_dead_letters: () => ({ count: 2, oldest_at: "2026-12-17T10:00:00Z" }),
    });
    await openTab("Alerts");
    expect(
      await screen.findByText(/2 messages from the payment partner could not be read/),
    ).toBeTruthy();
  });
  it("shows nothing when there are none", async () => {
    serve({
      ...base,
      admin_payments_alerts: () => alerts,
      admin_payments_dead_letters: () => ({ count: 0, oldest_at: null }),
    });
    await openTab("Alerts");
    await screen.findByText("Nothing needs attention.");
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });
});
