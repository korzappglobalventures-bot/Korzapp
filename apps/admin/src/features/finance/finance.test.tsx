import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapFinanceError } from "./errors";
import { hashOf, isUuid, rupeesToPaise } from "./money";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56730000-0000-7000-8000-000000000001";
const item = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  seller_id: SELLER,
  seller_name: "Fin One",
  amount_paise: 1_000_000,
  status: "pending",
  requested_at: "2026-12-12T10:00:00Z",
  reviewed_at: null,
  decision_reason: null,
  version: 1,
  bank: { holder: "Fin One Pvt Ltd", ifsc: "HDFC0001234", last4: "4321" },
  payable_paise: 3_960_000,
  payout: null,
  ...over,
});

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

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("money helpers", () => {
  it("turns rupees into paise and refuses anything else", () => {
    expect(rupeesToPaise("499.5")).toBe(49950);
    expect(rupeesToPaise("abc")).toBeNull();
    expect(rupeesToPaise("1.234")).toBeNull();
  });
  it("hashes the same input the same way and checks a uuid", () => {
    expect(hashOf([1, "a"])).toBe(hashOf([1, "a"]));
    expect(hashOf([1])).not.toBe(hashOf([2]));
    expect(isUuid(SELLER)).toBe(true);
    expect(isUuid("nope")).toBe(false);
  });
  it("maps server codes", () => {
    expect(mapFinanceError(new Error("maker_checker"))).toBe("makerChecker");
    expect(mapFinanceError(new Error("duplicate_reference"))).toBe("duplicate");
    expect(mapFinanceError(new Error("stale_version"))).toBe("stale");
    expect(mapFinanceError(new Error("exceeds_outstanding"))).toBe("exceeds");
  });
});

describe("admin finance", () => {
  it("lists pending requests with the bank last four digits and approves with the version it loaded", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [item()], next: null }),
      admin_settlement_decide: () => ({ id: "r1", status: "approved", version: 2 }),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    expect(await screen.findByText("Fin One")).toBeTruthy();
    expect(screen.getByText(/account ending 4321/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(calls("admin_settlement_decide")).toHaveLength(1));
    expect(calls("admin_settlement_decide")[0]![1]).toEqual({
      p_request_id: "r1",
      p_decision: "approve",
      p_reason: null,
      p_expected_version: 1,
    });
  });

  it("needs a reason to reject", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [item()], next: null }),
      admin_settlement_decide: () => ({}),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    await user.click(screen.getAllByRole("button", { name: "Reject" })[1]!);
    expect(await screen.findByText("Check this value.")).toBeTruthy();
    expect(calls("admin_settlement_decide")).toHaveLength(0);
  });

  it("records a payout only with a method, a UTR and a date, and shows a refusal in words", async () => {
    serve({
      admin_settlement_queue: () => ({
        items: [item({ status: "approved", version: 2 })],
        next: null,
      }),
      admin_record_payout: () => new Error("maker_checker"),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("button", { name: "Record payout" }));
    await user.click(screen.getAllByRole("button", { name: "Record payout" })[1]!);
    expect(await screen.findByText("Check this value.")).toBeTruthy();
    expect(calls("admin_record_payout")).toHaveLength(0);
    await user.type(screen.getByLabelText(/^UTR \/ reference/), "UTR123456789");
    await user.click(screen.getAllByRole("button", { name: "Record payout" })[1]!);
    await waitFor(() => expect(calls("admin_record_payout")).toHaveLength(1));
    expect(calls("admin_record_payout")[0]![1]).toMatchObject({
      p_request_id: "r1",
      p_method: "neft",
      p_utr: "UTR123456789",
      p_proof_path: null,
    });
    expect(await screen.findByText("A different person must do this step.")).toBeTruthy();
  });

  it("shows a completed request with its UTR and no action buttons", async () => {
    serve({
      admin_settlement_queue: () => ({
        items: [
          item({
            status: "completed",
            payout: {
              method: "neft",
              utr: "UTR123456789",
              transfer_date: "2026-12-12",
              has_proof: false,
            },
          }),
        ],
        next: null,
      }),
    });
    renderApp("/finance");
    expect(await screen.findByText(/UTR UTR123456789/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("records a COD payment in paise with an idempotency key", async () => {
    serve({
      admin_cod_accounts: () => ({
        sellers: [
          {
            seller_id: SELLER,
            seller_name: "Fin One",
            outstanding_paise: 40000,
            owed_paise: 40000,
            open_receivables: 1,
            payable_paise: 0,
            oldest_since: "2026-12-10T10:00:00Z",
          },
        ],
        unreconciled: [],
      }),
      admin_record_cod_remittance: () => ({ id: "m1", status: "recorded", replayed: false }),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("tab", { name: "COD" }));
    await user.click(await screen.findByRole("button", { name: "Record payment" }));
    await user.type(screen.getByLabelText("Amount (₹)"), "150");
    await user.type(screen.getByLabelText("Reference or receipt number"), "UPIREF0001");
    await user.click(screen.getAllByRole("button", { name: "Record payment" })[1]!);
    await waitFor(() => expect(calls("admin_record_cod_remittance")).toHaveLength(1));
    const a = calls("admin_record_cod_remittance")[0]![1] as Record<string, unknown>;
    expect(a).toMatchObject({
      p_seller_id: SELLER,
      p_amount_paise: 15000,
      p_method: "upi",
      p_reference: "UPIREF0001",
    });
    expect(String(a.p_idempotency_key).length).toBeGreaterThan(8);
  });

  it("does not let the person who recorded a payment reconcile it", async () => {
    serve({
      admin_cod_accounts: () => ({
        sellers: [],
        unreconciled: [
          {
            id: "m1",
            seller_id: SELLER,
            seller_name: "Fin One",
            amount_paise: 5000,
            method: "cash",
            reference: "RCPT-1",
            received_on: "2026-12-12",
            status: "recorded",
            recorded_by_me: true,
            reconcile_note: null,
          },
          {
            id: "m2",
            seller_id: SELLER,
            seller_name: "Fin One",
            amount_paise: 7000,
            method: "upi",
            reference: "UPI-2",
            received_on: "2026-12-12",
            status: "recorded",
            recorded_by_me: false,
            reconcile_note: null,
          },
        ],
      }),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("tab", { name: "COD" }));
    expect(await screen.findByText(/You recorded this/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Reconcile" })).toHaveLength(1);
  });

  it("shows deposit requests and asks for a UTR before approving a refund", async () => {
    serve({
      admin_deposit_queue: () => ({
        pending: [
          {
            id: "q1",
            seller_id: SELLER,
            seller_name: "Fin One",
            kind: "refund",
            amount_paise: 500000,
            reason: "Closing",
            created_at: "2026-12-12T10:00:00Z",
            version: 1,
            proposed_by_me: false,
          },
        ],
        sellers: [],
      }),
      admin_decide_deposit_request: () => ({}),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("tab", { name: "Deposits" }));
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Approve and record transfer" }));
    expect(await screen.findByText("Check this value.")).toBeTruthy();
    expect(calls("admin_decide_deposit_request")).toHaveLength(0);
    await user.type(
      screen.getByLabelText(/UTR \/ reference of the refund transfer/),
      "REFUTR12345",
    );
    await user.click(screen.getByRole("button", { name: "Approve and record transfer" }));
    await waitFor(() => expect(calls("admin_decide_deposit_request")).toHaveLength(1));
    expect(calls("admin_decide_deposit_request")[0]![1]).toMatchObject({
      p_request_id: "q1",
      p_decision: "approve",
      p_utr: "REFUTR12345",
    });
  });

  it("verifies a pending bank account for a seller", async () => {
    serve({
      admin_seller_finance: () => ({
        seller_id: SELLER,
        payable_paise: 0,
        receivable_paise: 0,
        reserved_paise: 0,
        available_paise: 0,
        bank: null,
        bank_pending: {
          id: "b1",
          holder: "Fin One Pvt Ltd",
          ifsc: "HDFC0001234",
          last4: "8765",
          status: "pending",
        },
      }),
      admin_verify_bank_account: () => ({ id: "b1", status: "verified" }),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("tab", { name: "Bank accounts" }));
    await user.type(screen.getByLabelText("Seller ID"), SELLER);
    await user.click(screen.getByRole("button", { name: "Load" }));
    await user.click(await screen.findByRole("button", { name: "Mark verified" }));
    await waitFor(() => expect(calls("admin_verify_bank_account")).toHaveLength(1));
    expect(calls("admin_verify_bank_account")[0]![1]).toEqual({
      p_bank_account_id: "b1",
      p_decision: "verify",
      p_reason: null,
    });
  });

  it("shows an error with a retry when the queue cannot be loaded", async () => {
    serve({ admin_settlement_queue: () => new Error("boom") });
    renderApp("/finance");
    expect(await screen.findByText("We could not load this. Try again.")).toBeTruthy();
  });
});
