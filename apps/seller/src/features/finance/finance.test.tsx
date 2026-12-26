import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapFinanceError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56730000-0000-7000-8000-000000000001";
const summary = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER,
  payable_paise: 3_960_000,
  receivable_paise: 40_000,
  reserved_paise: 0,
  available_paise: 3_920_000,
  in_progress_prepaid_net_paise: 0,
  bank: { id: "b1", holder: "Fin One Pvt Ltd", ifsc: "HDFC0001234", last4: "4321" },
  bank_pending: null,
  open_request: null,
  ...over,
});
const deposit = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER,
  required_paise: 5_000_000,
  balance_paise: 3_000_000,
  outstanding_paise: 2_000_000,
  refundable_paise: 3_000_000,
  receivable_paise: 0,
  movements: [
    {
      id: 1,
      kind: "received",
      amount_paise: 3_000_000,
      method: "neft",
      reference: "DEP0001",
      transfer_date: "2026-12-12",
      reason: null,
      at: "2026-12-12T10:00:00Z",
    },
  ],
  requests: [],
  ...over,
});
const cod = {
  seller_id: SELLER,
  totals: {
    delivered_shipments: 2,
    collected_paise: 80_000,
    owed_paise: 800,
    outstanding_paise: 400,
  },
  remitted_paise: 400,
  reconciled_paise: 150,
  discrepancy_paise: 50,
  receivables: [
    {
      shipment_id: "s1",
      order_no: "KZ-1",
      collected_paise: 40_000,
      owed_paise: 400,
      outstanding_paise: 0,
      status: "settled",
      since: "2026-12-10T10:00:00Z",
    },
  ],
  remittances: [
    {
      id: "m1",
      amount_paise: 400,
      method: "upi",
      reference: "UPIREF1",
      received_on: "2026-12-12",
      status: "reconciled",
    },
  ],
};

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_notifications")
      return { data: { items: [], next: null, unread_count: 0 }, error: null };
    const h = handlers[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h((args ?? {}) as Record<string, unknown>);
    return out instanceof Error
      ? { data: null, error: { message: out.message } }
      : { data: out, error: null };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("mapFinanceError", () => {
  it("maps server codes", () => {
    expect(mapFinanceError(new Error("exceeds_available"))).toBe("exceedsAvailable");
    expect(mapFinanceError(new Error("request_open"))).toBe("requestOpen");
    expect(mapFinanceError(new Error("bank_not_verified"))).toBe("bankNotVerified");
    expect(mapFinanceError(new Error("Failed to fetch"))).toBe("network");
  });
});

describe("payments screen", () => {
  it("shows the balances and the verified bank account with its last four digits", async () => {
    serve({ seller_finance_summary: () => summary() });
    renderApp("/payments");
    expect(await screen.findByText("You can ask for")).toBeTruthy();
    expect(screen.getByText("Fin One Pvt Ltd, account ending 4321")).toBeTruthy();
  });

  it("labels the owner-only actions for shop staff instead of offering them (class A 14)", async () => {
    serve({
      seller_finance_summary: () => summary(),
      // api.get_my_store answers can_edit false for staff without store.settings: the screen's owner hint.
      get_my_store: () => ({
        seller_id: SELLER,
        display_name: "Fin One",
        slug: "fin-one",
        status: "approved",
        logo_path: null,
        description: null,
        maker_story: null,
        grievance: { name: null, phone: null, email: null },
        version: 1,
        can_edit: false,
        updated_at: null,
      }),
    });
    renderApp("/payments");
    expect(await screen.findByText("Only the shop owner can ask for a payout.")).toBeTruthy();
    expect(
      screen.getByText("Only the shop owner can add or change the bank account."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send request" })).toBeNull();
  });

  it("shows the KPI row with what Korzapp owes and what the seller owes", async () => {
    serve({ seller_finance_summary: () => summary() });
    renderApp("/payments");
    await screen.findByText("You can ask for");
    expect(screen.getByText("Korzapp owes you")).toBeTruthy();
    expect(screen.getByText("You owe Korzapp")).toBeTruthy();
    expect(screen.getByText("₹39,600")).toBeTruthy();
    expect(screen.getByText("₹400")).toBeTruthy();
  });

  it("puts the payout request right below the balance on a phone (owner decision 12)", async () => {
    serve({ seller_finance_summary: () => summary({ reserved_paise: 5_000 }) });
    renderApp("/payments");
    const available = (await screen.findByText("You can ask for")).closest("div.rounded-2xl")!;
    const request = screen.getByTestId("payout-request-card");
    const other = screen.getByText("Korzapp owes you").closest("div.rounded-2xl")!;
    const order = (el: Element) => {
      const m = /(?:^|\s)(order-(?:first|\d))(?:\s|$)/.exec(el.className);
      return m![1];
    };
    expect(order(available)).toBe("order-first");
    expect(order(request)).toBe("order-2");
    expect(order(other)).toBe("order-3");
    // Large screens keep the numbers in one row above the request.
    expect(request.className).toContain("lg:order-last");
    expect(other.className).toContain("lg:order-none");
  });

  it("fills the amount with the available balance when Use max is clicked", async () => {
    serve({ seller_finance_summary: () => summary() });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.click(await screen.findByRole("button", { name: "Use max" }));
    expect((screen.getByLabelText(/Amount/) as HTMLInputElement).value).toBe("39,200");
  });

  it("validates the amount before calling the server", async () => {
    serve({ seller_finance_summary: () => summary() });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.type(await screen.findByLabelText(/Amount/), "99999999");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText(/Enter an amount from ₹0.01 to/)).toBeTruthy();
    expect(calls("seller_request_settlement")).toHaveLength(0);
  });

  it("sends a request in paise with an idempotency key", async () => {
    serve({
      seller_finance_summary: () => summary(),
      seller_request_settlement: () => ({ id: "r1", amount_paise: 10000, status: "pending" }),
    });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.type(await screen.findByLabelText(/Amount/), "100");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(calls("seller_request_settlement")).toHaveLength(1));
    const args = calls("seller_request_settlement")[0]![1] as {
      p_amount_paise: number;
      p_idempotency_key: string;
    };
    expect(args.p_amount_paise).toBe(10000);
    expect(args.p_idempotency_key.length).toBeGreaterThan(8);
    // next to the button and in a toast
    expect((await screen.findAllByText(/Request sent/)).length).toBeGreaterThan(0);
  });

  it("shows no test payout button unless the database says it is a test system", async () => {
    serve({ seller_finance_summary: () => summary(), dev_flash_enabled: () => false });
    renderApp("/payments");
    await screen.findByLabelText(/Amount/);
    expect(screen.queryByRole("button", { name: "Pay me now (test)" })).toBeNull();
    expect(screen.queryByText("Test mode")).toBeNull();
  });

  it("shows a test-mode pill next to the test payout button", async () => {
    serve({ seller_finance_summary: () => summary(), dev_flash_enabled: () => true });
    renderApp("/payments");
    await screen.findByRole("button", { name: "Pay me now (test)" });
    expect(screen.getByText("Test mode")).toBeTruthy();
  });

  it("test system: a flash payout sends the amount in paise and says nothing was transferred", async () => {
    serve({
      seller_finance_summary: () => summary(),
      dev_flash_enabled: () => true,
      dev_flash_payout: () => ({ id: "r1", status: "completed", utr: "FLASHABCDEF1234" }),
    });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.type(await screen.findByLabelText(/Amount/), "100");
    await user.click(await screen.findByRole("button", { name: "Pay me now (test)" }));
    await waitFor(() => expect(calls("dev_flash_payout")).toHaveLength(1));
    const args = calls("dev_flash_payout")[0]![1] as {
      p_amount_paise: number;
      p_idempotency_key: string;
    };
    expect(args.p_amount_paise).toBe(10000);
    expect(args.p_idempotency_key.length).toBeGreaterThan(8);
    expect(calls("seller_request_settlement")).toHaveLength(0);
    expect(await screen.findByText(/Test payout done/)).toBeTruthy();
  });

  it("explains a refused flash payout in words", async () => {
    serve({
      seller_finance_summary: () => summary(),
      dev_flash_enabled: () => true,
      dev_flash_payout: () => new Error("dev_only"),
    });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.type(await screen.findByLabelText(/Amount/), "100");
    await user.click(await screen.findByRole("button", { name: "Pay me now (test)" }));
    expect(await screen.findByText("Test payouts work only on the test system.")).toBeTruthy();
  });

  it("explains a refusal without raw server text", async () => {
    serve({
      seller_finance_summary: () => summary(),
      seller_request_settlement: () => new Error("request_open"),
    });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.type(await screen.findByLabelText(/Amount/), "100");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("You already have a request in progress.")).toBeTruthy();
  });

  it("explains route_managed in plain words", async () => {
    serve({
      seller_finance_summary: () => summary(),
      seller_request_settlement: () => new Error("route_managed"),
    });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.type(await screen.findByLabelText(/Amount/), "100");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(
      await screen.findByText(
        "Your payouts are sent automatically, so a manual request is not possible.",
      ),
    ).toBeTruthy();
  });

  it("hides the request form for a seller paid through route and shows what is held", async () => {
    serve({ seller_finance_summary: () => summary({ payout_mode: "route", held_paise: 250000 }) });
    renderApp("/payments");
    expect(await screen.findByText(/sent to your bank account automatically/)).toBeTruthy();
    expect(screen.getByText(/Held until the return period ends: ₹2,500/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send request" })).toBeNull();
    expect(screen.queryByLabelText(/Amount/)).toBeNull();
  });

  it("shows the open request and lets a pending one be cancelled", async () => {
    serve({
      seller_finance_summary: () =>
        summary({
          open_request: {
            id: "r1",
            amount_paise: 10000,
            status: "pending",
            requested_at: "2026-12-12T10:00:00Z",
          },
        }),
      seller_cancel_settlement: () => ({ id: "r1", status: "cancelled" }),
    });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.click(await screen.findByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(calls("seller_cancel_settlement")).toHaveLength(1));
    expect(calls("seller_cancel_settlement")[0]![1]).toEqual({ p_request_id: "r1" });
  });

  it("does not offer a payout without a verified bank account", async () => {
    serve({
      seller_finance_summary: () =>
        summary({
          bank: null,
          bank_pending: {
            id: "b2",
            holder: "X",
            ifsc: "HDFC0001234",
            last4: "8765",
            status: "pending",
          },
        }),
    });
    renderApp("/payments");
    expect(await screen.findByText(/waiting for verification/)).toBeTruthy();
    // no greyed-out form: one line says why a payout cannot be asked for now
    expect(screen.queryByRole("button", { name: "Send request" })).toBeNull();
    expect(screen.getByText(/once a bank account is added and verified/)).toBeTruthy();
  });

  it("lists settlements with the payout reference", async () => {
    serve({
      seller_finance_summary: () => summary(),
      seller_settlement_requests: () => ({
        items: [
          {
            id: "r1",
            amount_paise: 10000,
            status: "completed",
            requested_at: "2026-12-12T10:00:00Z",
            reviewed_at: "2026-12-12T11:00:00Z",
            decision_reason: null,
            payout: { method: "neft", utr: "UTR123456789", transfer_date: "2026-12-12" },
          },
        ],
        next: null,
      }),
    });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.click(await screen.findByRole("tab", { name: "Settlements" }));
    const table = await screen.findByRole("table");
    expect(within(table).getByText(/UTR123456789/)).toBeTruthy();
    expect(within(table).getByText("Paid")).toBeTruthy();
  });

  it("shows the statement with the order number and an empty state", async () => {
    serve({
      seller_finance_summary: () => summary(),
      seller_statement: () => ({
        items: [
          {
            line_id: 9,
            direction: "C",
            amount_paise: 39600,
            account: "seller_payable",
            kind: "sale",
            status: "posted",
            at: "2026-12-12T10:00:00Z",
            source_type: "shipment",
            order_no: "KZ-77",
            reference: null,
          },
        ],
        next: null,
      }),
    });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.click(await screen.findByRole("tab", { name: "Statement" }));
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Sale credited to you")).toBeTruthy();
    expect(within(table).getByText(/Order KZ-77/)).toBeTruthy();
    // Class A 11: each line opens a prefilled payment ticket.
    const ask = within(table).getByRole("link", { name: /^Question this line/ });
    const href = new URL(ask.getAttribute("href") ?? "", "http://x");
    expect(href.pathname).toBe("/support");
    expect(href.searchParams.get("category")).toBe("payment_refund");
    expect(href.searchParams.get("body")).toContain("KZ-77");
  });

  it("downloads every page of the statement as one CSV file", async () => {
    const line = (id: number) => ({
      line_id: id,
      direction: "C",
      amount_paise: 1000 * id,
      account: "seller_payable",
      kind: "sale",
      status: "posted",
      at: "2026-12-12T10:00:00Z",
      source_type: "shipment",
      order_no: `KZ-${id}`,
      reference: null,
    });
    serve({
      seller_finance_summary: () => summary(),
      seller_statement: (args) =>
        args["p_after"]
          ? { items: [line(2)], next: null }
          : { items: [line(1)], next: { line_id: 1 } },
    });
    const created: Blob[] = [];
    const createObjectURL = vi.fn((b: Blob) => {
      created.push(b);
      return "blob:x";
    });
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const user = userEvent.setup();
    renderApp("/payments");
    await user.click(await screen.findByRole("tab", { name: "Statement" }));
    await user.click(await screen.findByRole("button", { name: "Download statement (CSV)" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    const text = await created[0]!.text();
    expect(text).toContain("Date (IST),Entry,Order,Reference,Amount (₹),Status");
    expect(text).toContain("KZ-1");
    expect(text).toContain("KZ-2");
    expect(calls("seller_statement").length).toBeGreaterThanOrEqual(2);
    click.mockRestore();
  });

  it("shows the COD account with collected, remitted, reconciled and discrepancy", async () => {
    serve({ seller_finance_summary: () => summary(), seller_cod_account: () => cod });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.click(await screen.findByRole("tab", { name: "COD account" }));
    expect(await screen.findByText("Collected from customers")).toBeTruthy();
    expect(screen.getByText("Needs a check")).toBeTruthy();
    expect(screen.getByText(/UPIREF1/)).toBeTruthy();
  });

  it("shows the deposit and validates a refund request", async () => {
    serve({
      seller_finance_summary: () => summary(),
      seller_deposit: () => deposit(),
      seller_request_deposit_refund: () =>
        deposit({
          requests: [
            {
              id: "q1",
              kind: "refund",
              amount_paise: 100000,
              reason: "Closing",
              status: "pending",
              decision_note: null,
              created_at: "2026-12-12T10:00:00Z",
              version: 1,
            },
          ],
        }),
    });
    const user = userEvent.setup();
    renderApp("/payments");
    await user.click(await screen.findByRole("tab", { name: "Deposit" }));
    expect(await screen.findByText("Held by Korzapp")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send refund request" }));
    expect(await screen.findByText(/Write a few words/)).toBeTruthy();
    expect(calls("seller_request_deposit_refund")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Amount/), "1000");
    await user.type(screen.getByLabelText(/Why do you want it back/), "Closing");
    await user.click(screen.getByRole("button", { name: "Send refund request" }));
    await waitFor(() => expect(calls("seller_request_deposit_refund")).toHaveLength(1));
    expect(calls("seller_request_deposit_refund")[0]![1]).toMatchObject({
      p_amount_paise: 100000,
      p_reason: "Closing",
    });
  });

  it("shows an error with a retry when the summary cannot be loaded", async () => {
    serve({ seller_finance_summary: () => new Error("boom") });
    renderApp("/payments");
    expect(await screen.findByText("Could not load this part of Payments")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  describe("bank change and activity", () => {
    it("validates the form before anything is sent", async () => {
      serve({ seller_finance_summary: () => summary() });
      const user = userEvent.setup();
      renderApp("/payments");
      await user.click(await screen.findByRole("button", { name: "Change bank account" }));
      await user.type(screen.getByLabelText(/Account holder name/), "New Holder");
      await user.type(screen.getByLabelText(/IFSC code/), "BAD");
      await user.type(screen.getByLabelText(/Account number(?! again)/), "12345678");
      await user.type(screen.getByLabelText(/Account number again/), "1234");
      await user.click(screen.getByRole("button", { name: "Send for verification" }));
      expect(await screen.findByText("IFSC is 11 characters, like SBIN0001234.")).toBeTruthy();
      expect(screen.getByText("The two account numbers do not match.")).toBeTruthy();
      expect(supabaseMock.functions.invoke).not.toHaveBeenCalled();
      expect(calls("seller_change_bank_account")).toHaveLength(0);
    });

    it("encrypts the number first and sends only the ciphertext and the last four digits", async () => {
      supabaseMock.functions.invoke.mockResolvedValue({
        data: { enc: "QUJDRA==", last4: "9012", key_id: "dev-1" },
        error: null,
      });
      serve({
        seller_finance_summary: () => summary(),
        seller_change_bank_account: () => ({ id: "b2", status: "pending", last4: "9012" }),
      });
      const user = userEvent.setup();
      renderApp("/payments");
      await user.click(await screen.findByRole("button", { name: "Change bank account" }));
      await user.type(screen.getByLabelText(/Account holder name/), "New Holder");
      await user.type(screen.getByLabelText(/IFSC code/), "icic0004321");
      await user.type(screen.getByLabelText(/Account number(?! again)/), "123456789012");
      await user.type(screen.getByLabelText(/Account number again/), "123456789012");
      await user.click(screen.getByRole("button", { name: "Send for verification" }));
      await waitFor(() => expect(calls("seller_change_bank_account")).toHaveLength(1));
      expect(supabaseMock.functions.invoke).toHaveBeenCalledWith("encrypt-kyc-field", {
        body: { seller_id: SELLER, field: "bank_account", value: "123456789012" },
      });
      const args = calls("seller_change_bank_account")[0]![1] as Record<string, unknown>;
      expect(args).toMatchObject({
        p_holder: "New Holder",
        p_ifsc: "ICIC0004321",
        p_account_enc: "QUJDRA==",
        p_account_last4: "9012",
        p_key_id: "dev-1",
      });
      expect(JSON.stringify(args)).not.toContain("123456789012");
      expect(await screen.findByText("New account sent for verification.")).toBeTruthy();
    });

    it("shows the new account as waiting while the old one stays, and does not offer a payout meanwhile", async () => {
      serve({
        seller_finance_summary: () =>
          summary({
            bank_pending: {
              id: "b2",
              holder: "New",
              ifsc: "ICIC0004321",
              last4: "9012",
              status: "pending",
            },
          }),
      });
      renderApp("/payments");
      expect(
        await screen.findByText(/new account ending 9012 is waiting for verification/),
      ).toBeTruthy();
      expect(screen.getByText("Fin One Pvt Ltd, account ending 4321")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Send request" })).toBeNull();
      expect(screen.getByText(/once a bank account is added and verified/)).toBeTruthy();
    });

    it("explains a refused change without raw server text", async () => {
      supabaseMock.functions.invoke.mockResolvedValue({
        data: { enc: "QUJDRA==", last4: "9012", key_id: "dev-1" },
        error: null,
      });
      serve({
        seller_finance_summary: () => summary(),
        seller_change_bank_account: () => new Error("request_open"),
      });
      const user = userEvent.setup();
      renderApp("/payments");
      await user.click(await screen.findByRole("button", { name: "Change bank account" }));
      await user.type(screen.getByLabelText(/Account holder name/), "New Holder");
      await user.type(screen.getByLabelText(/IFSC code/), "ICIC0004321");
      await user.type(screen.getByLabelText(/Account number(?! again)/), "123456789012");
      await user.type(screen.getByLabelText(/Account number again/), "123456789012");
      await user.click(screen.getByRole("button", { name: "Send for verification" }));
      expect(await screen.findByText("You already have a request in progress.")).toBeTruthy();
    });

    it("lists the shop's finance activity with plain words and the payout reference", async () => {
      serve({
        seller_finance_summary: () => summary(),
        seller_finance_activity: () => ({
          items: [
            {
              id: 9,
              at: "2026-12-12T10:00:00Z",
              action: "finance.payout.record",
              actor_role: "finance_maker",
              detail: { amount_paise: 10000, utr: "UTR123456789" },
            },
            {
              id: 8,
              at: "2026-12-12T09:00:00Z",
              action: "finance.unknown.thing",
              actor_role: null,
              detail: {},
            },
          ],
          next: null,
        }),
      });
      const user = userEvent.setup();
      renderApp("/payments");
      await user.click(await screen.findByRole("tab", { name: "Activity" }));
      const table = await screen.findByRole("table");
      expect(within(table).getByText("Payout sent")).toBeTruthy();
      expect(within(table).getByText(/UTR123456789/)).toBeTruthy();
      expect(within(table).getByText("Payment update")).toBeTruthy();
    });

    it("shows an empty state", async () => {
      serve({
        seller_finance_summary: () => summary(),
        seller_finance_activity: () => ({ items: [], next: null }),
      });
      const user = userEvent.setup();
      renderApp("/payments");
      await user.click(await screen.findByRole("tab", { name: "Activity" }));
      expect(await screen.findByText("No payment activity yet.")).toBeTruthy();
    });
  });
});
