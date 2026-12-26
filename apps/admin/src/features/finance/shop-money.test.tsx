import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56730000-0000-7000-8000-000000000001";
type Handler = (args: Record<string, unknown>) => unknown;

function serve(handlers: Record<string, Handler>, held: (key: string) => boolean = () => true) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (name === "holds_permission") return { data: held(String(a.p_key)), error: null };
    const base: Record<string, Handler> = {
      admin_settlement_queue: () => ({ items: [], next: null }),
      admin_cod_accounts: () => ({ sellers: [] }),
      admin_sellers_list: () => ({
        items: [{ seller_id: SELLER, display_name: "Fin One", city: "Kota" }],
      }),
    };
    const h = handlers[name] ?? base[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h(a);
    return out instanceof Error
      ? { data: null, error: { message: out.message } }
      : { data: out, error: null };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

const finance = (mode: "manual" | "route") => ({
  seller_id: SELLER,
  payable_paise: 0,
  receivable_paise: 0,
  reserved_paise: 0,
  available_paise: 0,
  bank: null,
  bank_pending: null,
  held_paise: 0,
  payout_mode: mode,
});

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

async function openBanks() {
  const user = userEvent.setup();
  renderApp("/finance");
  await user.click(await screen.findByRole("tab", { name: "Bank and payouts" }));
  await user.type(screen.getByLabelText(/^Shop/), "Fin");
  await user.click(await screen.findByRole("button", { name: /Fin One/ }));
  return user;
}

describe("admin finance: payout mode (class A 16)", () => {
  it("shows how a shop is paid and switches it with a reason", async () => {
    serve({
      admin_seller_finance: () => finance("manual"),
      admin_set_payout_mode: () => ({ seller_id: SELLER, mode: "route", changed: true }),
    });
    const user = await openBanks();
    expect(await screen.findByText("By hand: staff record each bank transfer")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Pay through the payment partner" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "Linked account is active");
    await user.click(
      within(dialog).getByRole("button", { name: "Pay through the payment partner" }),
    );
    await waitFor(() => expect(calls("admin_set_payout_mode")).toHaveLength(1));
    expect(calls("admin_set_payout_mode")[0]![1]).toEqual({
      p_seller_id: SELLER,
      p_mode: "route",
      p_reason: "Linked account is active",
    });
  });

  it("names the refusal when a settlement request is open", async () => {
    serve({
      admin_seller_finance: () => finance("manual"),
      admin_set_payout_mode: () => new Error("request_open"),
    });
    const user = await openBanks();
    await user.click(
      await screen.findByRole("button", { name: "Pay through the payment partner" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "Try it");
    await user.click(
      within(dialog).getByRole("button", { name: "Pay through the payment partner" }),
    );
    expect(
      await within(dialog).findByText(
        "This shop has an open settlement request. Finish or reject it first.",
      ),
    ).toBeTruthy();
  });

  it("offers no switch without the payout mode permission", async () => {
    serve(
      { admin_seller_finance: () => finance("route") },
      (key) => key !== "payments.payout_mode.manage",
    );
    await openBanks();
    expect(await screen.findByText("Through the payment partner, as held transfers")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pay by hand" })).toBeNull();
  });
});

describe("admin finance: one shop's deposit (class A 16)", () => {
  it("opens the deposit history of a listed shop", async () => {
    serve({
      admin_deposit_queue: () => ({
        pending: [],
        sellers: [
          {
            seller_id: SELLER,
            seller_name: "Fin One",
            required_paise: 500000,
            balance_paise: 200000,
            outstanding_paise: 300000,
          },
        ],
      }),
      admin_seller_deposit: () => ({
        seller_id: SELLER,
        required_paise: 500000,
        balance_paise: 200000,
        outstanding_paise: 300000,
        refundable_paise: 200000,
        receivable_paise: 0,
        movements: [
          {
            id: 1,
            kind: "received",
            amount_paise: 200000,
            method: "upi",
            reference: "UTR1",
            transfer_date: "2026-12-10",
            reason: null,
            at: "2026-12-10T05:00:00Z",
          },
        ],
        requests: [
          {
            id: "r1",
            kind: "refund",
            amount_paise: 50000,
            reason: "Closing the shop",
            status: "rejected",
            decision_note: null,
            created_at: "2026-12-11T05:00:00Z",
          },
        ],
      }),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("tab", { name: "Deposits" }));
    await user.click(await screen.findByRole("button", { name: "Deposit history" }));
    expect(await screen.findByText("Received")).toBeTruthy();
    expect(screen.getByText(/UTR1/)).toBeTruthy();
    expect(screen.getByText("Rejected")).toBeTruthy();
    expect(calls("admin_seller_deposit")[0]![1]).toEqual({ p_seller_id: SELLER });
  });
});

describe("admin finance: reconciliation runs (class A 16)", () => {
  it("lists every run with its result in words", async () => {
    serve({
      admin_recon_overview: () => ({
        open_by_severity: {},
        open_by_type: {},
        last_runs: [],
        awaiting_settlement: { payments: 0, amount_paise: 0 },
        pollers: [],
      }),
      admin_recon_breaks: () => ({ items: [], next_after: null }),
      admin_recon_break_marks: () => [],
      admin_recon_runs: () => [
        {
          id: 2,
          kind: "daily",
          recon_date: "2026-12-16",
          status: "no_data",
          started_at: "2026-12-17T01:00:00Z",
          finished_at: "2026-12-17T01:01:00Z",
          rows_seen: 0,
          rows_new: 0,
          rows_rejected: 0,
          error_code: null,
        },
      ],
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("tab", { name: "Reconciliation" }));
    await user.click(await screen.findByRole("button", { name: "Show runs" }));
    const table = await screen.findByRole("table", { name: "All reconciliation runs" });
    expect(within(table).getByText("No data from the partner")).toBeTruthy();
    expect(within(table).getByText("Daily")).toBeTruthy();
    expect(within(table).getByText("0 read, 0 new, 0 refused")).toBeTruthy();
  });
});
