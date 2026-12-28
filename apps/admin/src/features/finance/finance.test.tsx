import { screen, waitFor, within } from "@testing-library/react";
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
/** The hidden native input behind the shared FileInput button. */
const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;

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
    expect(await screen.findByText("Payout request approved.")).toBeTruthy();
  });

  it("needs a reason to reject", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [item()], next: null }),
      admin_settlement_decide: () => ({}),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Reject request" }));
    expect(await dialog.findByText("Write the reason, at least 3 characters.")).toBeTruthy();
    expect(dialog.getByLabelText(/^Reason/).getAttribute("aria-invalid")).toBe("true");
    expect(calls("admin_settlement_decide")).toHaveLength(0);
    await user.type(dialog.getByLabelText(/^Reason/), "Wrong amount");
    await user.click(dialog.getByRole("button", { name: "Reject request" }));
    await waitFor(() => expect(calls("admin_settlement_decide")).toHaveLength(1));
    expect(calls("admin_settlement_decide")[0]![1]).toMatchObject({
      p_decision: "reject",
      p_reason: "Wrong amount",
    });
    expect(await screen.findByText("Payout request rejected.")).toBeTruthy();
  });

  it("shows no test payout button unless the database says it is a test system", async () => {
    serve({ admin_settlement_queue: () => ({ items: [item({ status: "pending" })], next: null }) });
    renderApp("/finance");
    await screen.findByRole("button", { name: "Approve" });
    expect(screen.queryByRole("button", { name: "Pay now (test)" })).toBeNull();
  });

  it("test system: Pay now completes an open request at once, even a pending one", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [item({ status: "pending" })], next: null }),
      dev_flash_enabled: () => true,
      dev_flash_settle_request: () => ({ id: "r1", status: "completed" }),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("button", { name: "Pay now (test)" }));
    await waitFor(() => expect(calls("dev_flash_settle_request")).toHaveLength(1));
    expect(calls("dev_flash_settle_request")[0]![1]).toMatchObject({ p_request_id: "r1" });
    expect(calls("admin_record_payout")).toHaveLength(0);
  });

  it("test system: a refusal is shown in words", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [item({ status: "approved" })], next: null }),
      dev_flash_enabled: () => true,
      dev_flash_settle_request: () => new Error("dev_only"),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("button", { name: "Pay now (test)" }));
    expect(await screen.findByText("Test payouts work only on the test system.")).toBeTruthy();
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
    expect(await screen.findByText("Enter the UTR or reference.")).toBeTruthy();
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
    await user.type(screen.getByLabelText(/^Amount received/), "150");
    await user.type(screen.getByLabelText(/^Reference or receipt number/), "UPIREF0001");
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
    expect(await screen.findByText("Enter the UTR or reference.")).toBeTruthy();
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
      admin_sellers_list: () => ({
        items: [{ seller_id: SELLER, display_name: "Fin One", city: "Kota" }],
      }),
    });
    const user = userEvent.setup();
    renderApp("/finance");
    await user.click(await screen.findByRole("tab", { name: "Bank and payouts" }));
    // a shop is chosen by its name, never by a typed id
    await user.type(screen.getByLabelText(/^Shop/), "Fin");
    await user.click(await screen.findByRole("button", { name: /Fin One/ }));
    expect(await screen.findByRole("heading", { name: "Fin One" })).toBeTruthy();
    expect(screen.getByText(/account ending 8765/)).toBeTruthy();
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
    expect(await screen.findByText("Could not load payout requests")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("shows a refused tab as no access, without a retry", async () => {
    serve({ admin_settlement_queue: () => new Error("forbidden") });
    renderApp("/finance");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows only the tabs a role can open and lands on the first one (linked accounts only)", async () => {
    supabaseMock.rpc.mockImplementation(async (name, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      // an ops_admin: enters the admin app through orders.view and holds no settlement key
      if (name === "holds_permission")
        return {
          data: a.p_key === "payments.linked_account.manage" || a.p_key === "orders.view",
          error: null,
        };
      if (name === "admin_linked_accounts_list")
        return {
          data: { route_in_force: true, enabled: true, counts: {}, items: [], next: null },
          error: null,
        };
      return { data: null, error: { message: "forbidden" } };
    });
    renderApp("/finance");
    const tab = await screen.findByRole("tab", { name: "Linked accounts" });
    expect(tab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(await screen.findByText("No linked accounts yet.")).toBeTruthy();
    expect(calls("admin_settlement_queue")).toHaveLength(0);
    expect(calls("admin_payments_alerts")).toHaveLength(0);
  });

  describe("payout proof, bank-change warning and audit", () => {
    const approved = () => item({ status: "approved", version: 2 });
    const fillPayout = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(await screen.findByRole("button", { name: "Record payout" }));
      await user.type(screen.getByLabelText(/^UTR \/ reference/), "UTR123456789");
    };

    it("uploads the proof first, then records the payout with its path", async () => {
      const upload = vi.fn(async (path: string) => ({ data: { path }, error: null }));
      supabaseMock.storage.from.mockReturnValue({ upload } as never);
      serve({
        admin_settlement_queue: () => ({ items: [approved()], next: null }),
        admin_record_payout: () => ({ status: "completed" }),
      });
      const user = userEvent.setup({ applyAccept: false });
      renderApp("/finance");
      await fillPayout(user);
      await user.upload(fileInput(), new File(["x"], "advice.pdf", { type: "application/pdf" }));
      await user.click(screen.getAllByRole("button", { name: "Record payout" })[1]!);
      await waitFor(() => expect(calls("admin_record_payout")).toHaveLength(1));
      expect(supabaseMock.storage.from).toHaveBeenCalledWith("payout-proof");
      const path = String(upload.mock.calls[0]![0]);
      expect(path).toMatch(/^payouts\/r1\/[0-9a-f-]{36}\.pdf$/);
      expect(calls("admin_record_payout")[0]![1]).toMatchObject({
        p_proof_path: path,
        p_utr: "UTR123456789",
      });
    });

    it("works without a proof file", async () => {
      serve({
        admin_settlement_queue: () => ({ items: [approved()], next: null }),
        admin_record_payout: () => ({ status: "completed" }),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await fillPayout(user);
      await user.click(screen.getAllByRole("button", { name: "Record payout" })[1]!);
      await waitFor(() => expect(calls("admin_record_payout")).toHaveLength(1));
      expect(calls("admin_record_payout")[0]![1]).toMatchObject({ p_proof_path: null });
    });

    it("refuses a proof of the wrong type or size before uploading", async () => {
      const upload = vi.fn();
      supabaseMock.storage.from.mockReturnValue({ upload } as never);
      serve({
        admin_settlement_queue: () => ({ items: [approved()], next: null }),
        admin_record_payout: () => ({}),
      });
      const user = userEvent.setup({ applyAccept: false });
      renderApp("/finance");
      await fillPayout(user);
      await user.upload(
        fileInput(),
        new File(["x"], "a.exe", { type: "application/x-msdownload" }),
      );
      await user.click(screen.getAllByRole("button", { name: "Record payout" })[1]!);
      expect(await screen.findByText("Use a PDF, PNG, JPG or WebP file.")).toBeTruthy();
      expect(upload).not.toHaveBeenCalled();
      expect(calls("admin_record_payout")).toHaveLength(0);
    });

    it("removes the uploaded file again when the payout is refused", async () => {
      const upload = vi.fn(async (path: string) => ({ data: { path }, error: null }));
      const remove = vi.fn(async (_p: string[]) => ({ data: [], error: null }));
      supabaseMock.storage.from.mockReturnValue({ upload, remove } as never);
      serve({
        admin_settlement_queue: () => ({ items: [approved()], next: null }),
        admin_record_payout: () => new Error("duplicate_reference"),
      });
      const user = userEvent.setup({ applyAccept: false });
      renderApp("/finance");
      await fillPayout(user);
      await user.upload(fileInput(), new File(["x"], "advice.png", { type: "image/png" }));
      await user.click(screen.getAllByRole("button", { name: "Record payout" })[1]!);
      expect(await screen.findByText("That reference was already used.")).toBeTruthy();
      expect(remove).toHaveBeenCalledWith([String(upload.mock.calls[0]![0])]);
    });

    it("opens the proof of a completed payout through a short-lived link", async () => {
      const createSignedUrl = vi.fn(async (_p: string, _s: number) => ({
        data: { signedUrl: "https://signed.example/proof" },
        error: null,
      }));
      supabaseMock.storage.from.mockReturnValue({ createSignedUrl } as never);
      const open = vi.spyOn(window, "open").mockReturnValue(null);
      serve({
        admin_settlement_queue: () => ({
          items: [
            item({
              status: "completed",
              payout: {
                method: "neft",
                utr: "UTR123456789",
                transfer_date: "2026-12-12",
                has_proof: true,
                proof_path: "payouts/r1/abc.pdf",
              },
            }),
          ],
          next: null,
        }),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("button", { name: "View proof" }));
      await waitFor(() =>
        expect(open).toHaveBeenCalledWith("https://signed.example/proof", "_blank", "noopener"),
      );
      expect(createSignedUrl).toHaveBeenCalledWith("payouts/r1/abc.pdf", 60);
      open.mockRestore();
    });

    it("warns when the seller has a bank change waiting", async () => {
      serve({
        admin_settlement_queue: () => ({
          items: [item({ bank_change_pending: true })],
          next: null,
        }),
      });
      renderApp("/finance");
      expect(await screen.findByText(/bank account change waiting for verification/)).toBeTruthy();
    });

    it("shows the audit history, filters it and pages with the server cursor", async () => {
      const rows = [
        {
          id: 9,
          at: "2026-12-12T10:00:00Z",
          action: "finance.payout.record",
          actor_role: "finance_maker",
          actor: "ab12cd",
          seller_id: SELLER,
          seller_name: "Fin One",
          reason: null,
          detail: { amount_paise: 10000, utr: "UTR123456789" },
        },
      ];
      serve({
        admin_finance_audit: (a) => ({
          items: a.p_after ? [] : rows,
          next: a.p_after ? null : { at: "2026-12-12T10:00:00Z", id: 9 },
          from: "2026-11-14",
          to: "2026-12-14",
        }),
        admin_sellers_list: () => ({
          items: [{ seller_id: SELLER, display_name: "Fin One", city: null }],
        }),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Audit" }));
      expect((await screen.findAllByText("Payout recorded")).length).toBeGreaterThan(1);
      expect(screen.getByText(/UTR UTR123456789/)).toBeTruthy();
      // the role in words, never the code
      expect(screen.getByText(/Finance maker, staff ref ab12cd/)).toBeTruthy();
      expect(screen.queryByText(/finance_maker/)).toBeNull();
      // an end date before the start date is refused under the field
      await user.type(screen.getByLabelText("From date"), "2026-12-10");
      await user.type(screen.getByLabelText(/^To date/), "2026-12-01");
      await user.click(screen.getByRole("button", { name: "Apply filters" }));
      expect(
        await screen.findByText("The end date must be on or after the start date."),
      ).toBeTruthy();
      await user.clear(screen.getByLabelText("From date"));
      await user.clear(screen.getByLabelText(/^To date/));
      await user.type(screen.getByLabelText(/^Shop/), "Fin");
      await user.click(await screen.findByRole("button", { name: /Fin One/ }));
      await user.selectOptions(screen.getByLabelText("Action"), "finance.payout.record");
      await user.click(screen.getByRole("button", { name: "Apply filters" }));
      await waitFor(() =>
        expect(
          calls("admin_finance_audit").some(
            (c) => (c[1] as { p_seller_id: string | null }).p_seller_id === SELLER,
          ),
        ).toBe(true),
      );
      expect(calls("admin_finance_audit").at(-1)![1]).toMatchObject({
        p_seller_id: SELLER,
        p_action: "finance.payout.record",
      });
      await user.click(await screen.findByRole("button", { name: "Show more" }));
      await waitFor(() =>
        expect(
          calls("admin_finance_audit").some((c) => (c[1] as { p_after: unknown }).p_after !== null),
        ).toBe(true),
      );
    });

    it("shows an empty state for the audit history", async () => {
      serve({
        admin_finance_audit: () => ({
          items: [],
          next: null,
          from: "2026-11-14",
          to: "2026-12-14",
        }),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Audit" }));
      expect(await screen.findByText("No money actions in this period.")).toBeTruthy();
    });
  });
  describe("refunds tab", () => {
    const refund = (over: Record<string, unknown> = {}) => ({
      id: "rf1",
      state: "manual",
      reason: "cancel",
      amount_paise: 15000,
      initiated_at: "2026-12-16T10:00:00Z",
      since: "2026-12-16T10:00:00Z",
      code: "not_refundable",
      provider: "razorpay",
      provider_payment_id: "pay_1",
      order_no: "KZ-1",
      reference: null,
      recorded_at: null,
      recorded_by_me: false,
      version: 1,
      ...over,
    });
    it("records the partner reference of a manual refund", async () => {
      serve({
        admin_manual_refunds: () => ({ items: [refund()] }),
        admin_manual_refund_record: () => ({ id: "rf1", status: "manual", recorded: true }),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Refunds" }));
      expect(await screen.findByText("Needs a manual refund")).toBeTruthy();
      expect(screen.getByText("Not refundable")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Record reference" }));
      await user.type(await screen.findByLabelText(/^Partner refund reference/), "RZP-REF-1");
      await user.click(screen.getByRole("button", { name: "Record" }));
      await waitFor(() => expect(calls("admin_manual_refund_record")).toHaveLength(1));
      expect(calls("admin_manual_refund_record")[0]![1]).toEqual({
        p_refund_id: "rf1",
        p_reference: "RZP-REF-1",
        p_note: null,
      });
    });
    it("lets a colleague confirm once a reference is recorded, and shows a server refusal in words", async () => {
      serve({
        admin_manual_refunds: () => ({
          items: [refund({ reference: "RZP-REF-1", recorded_by_me: false })],
        }),
        admin_manual_refund_confirm: () => new Error("maker_checker"),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Refunds" }));
      await user.click(await screen.findByRole("button", { name: "Confirm refund done" }));
      const dialog = within(await screen.findByRole("alertdialog"));
      await user.click(dialog.getByRole("button", { name: "Book refund as paid" }));
      expect(await dialog.findByText("A different person must do this step.")).toBeTruthy();
      expect(calls("admin_manual_refund_confirm")[0]![1]).toEqual({ p_refund_id: "rf1" });
    });
    it("releases a refund that waited for balance, with a reason", async () => {
      serve({
        admin_manual_refunds: () => ({ items: [refund({ state: "awaiting_float", code: null })] }),
        admin_refund_release_float: () => ({ id: "rf1", status: "initiated" }),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Refunds" }));
      expect(await screen.findByText("Waiting for balance")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Send again" }));
      await user.type(
        screen.getByLabelText(/^What was done \(for the audit trail\)/),
        "added funds",
      );
      await user.click(screen.getByRole("button", { name: "Send again" }));
      await waitFor(() => expect(calls("admin_refund_release_float")).toHaveLength(1));
      expect(calls("admin_refund_release_float")[0]![1]).toEqual({
        p_refund_id: "rf1",
        p_reason: "added funds",
      });
    });
    it("shows an empty state", async () => {
      serve({ admin_manual_refunds: () => ({ items: [] }) });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Refunds" }));
      expect(await screen.findByText("No refunds need hands-on work.")).toBeTruthy();
    });
  });

  describe("alerts and held tabs", () => {
    const alerts = (over: Record<string, unknown> = {}) => ({
      counts: { refunds: 1, invariant_breaks: 1, kyc_decrypt_refusals: 2, disputes: 1, total: 4 },
      alert_hours: 72,
      refunds: [
        {
          id: "rf1",
          state: "awaiting_float",
          reason: "cancel",
          amount_paise: 15000,
          since: "2026-12-16T10:00:00Z",
          order_no: "KZ-1",
        },
      ],
      invariant_breaks: [
        {
          id: 1,
          seller_id: SELLER,
          seller_name: "Fin One",
          kind: "held_exceeds_payable",
          check_date: "2026-12-16",
          payable_paise: 1000,
          held_paise: 5000,
          reserved_paise: 0,
          detected_at: "2026-12-16T21:10:00Z",
        },
      ],
      kyc_decrypt: { count: 2, last_at: "2026-12-16T09:00:00Z" },
      disputes: [
        {
          id: "d1",
          pa_dispute_id: "disp_1",
          status: "open",
          phase: "chargeback",
          amount_paise: 50000,
          respond_by: "2026-12-18T10:00:00Z",
          needs_review: false,
          matched: true,
          order_no: "KZ-9",
          near: true,
          overdue: false,
        },
      ],
      ...over,
    });
    it("shows the count on the tab and lists every kind of unresolved alert", async () => {
      serve({ admin_payments_alerts: () => alerts() });
      const user = userEvent.setup();
      renderApp("/finance");
      const tab = await screen.findByRole("tab", { name: "Alerts (4)" });
      await user.click(tab);
      expect(await screen.findByText("Refunds waiting for a person (1)")).toBeTruthy();
      expect(screen.getByText("Waiting for balance", { exact: false })).toBeTruthy();
      expect(screen.getByText("Disputes that need action (1)")).toBeTruthy();
      expect(screen.getByText("The response is due within 72 hours.")).toBeTruthy();
      expect(
        screen.getByText("Held money is more than the seller's balance", { exact: false }),
      ).toBeTruthy();
      expect(screen.getByText(/2 refused, the last at/)).toBeTruthy();
    });
    it("says nothing needs attention when every list is empty", async () => {
      serve({
        admin_payments_alerts: () =>
          alerts({
            counts: {
              refunds: 0,
              invariant_breaks: 0,
              kyc_decrypt_refusals: 0,
              disputes: 0,
              total: 0,
            },
            refunds: [],
            invariant_breaks: [],
            kyc_decrypt: { count: 0, last_at: null },
            disputes: [],
          }),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Alerts" }));
      expect(await screen.findByText("Nothing needs attention.")).toBeTruthy();
    });
    it("shows held money with ages and says when partner transfers are not in use", async () => {
      serve({
        admin_payments_alerts: () => new Error("forbidden"),
        admin_payments_overview: () => ({
          held: {
            total_paise: 250000,
            count: 1,
            items: [
              {
                shipment_id: "s1",
                order_no: "KZ-5",
                seller_id: SELLER,
                seller_name: "Fin One",
                amount_paise: 250000,
                state: "held",
                since: "2026-12-01T10:00:00Z",
                age_days: 16,
              },
            ],
          },
          disputes: [],
          transfers: { available: false },
          recon: { available: false },
        }),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Held and disputes" }));
      expect(await screen.findByText(/16 days/)).toBeTruthy();
      expect(screen.getByText("No disputes.")).toBeTruthy();
      expect(
        screen.getByText("Transfers through the payment partner are not in use."),
      ).toBeTruthy();
      expect(screen.queryByText(/Not available yet/)).toBeNull();
    });
    const transfer = (o: Record<string, unknown> = {}) => ({
      id: "tr1",
      shipment_id: "s1",
      order_no: "KZ-9",
      seller_id: SELLER,
      seller_name: "Fin One",
      kind: "order",
      state: "created_on_hold",
      amount_paise: 45000,
      topup_paise: 0,
      reversed_paise: 5000,
      attention: null,
      release_attempts: 0,
      age_days: 22,
      hold_alert: true,
      eligible_at: "2026-12-10T00:00:00Z",
      blockers: ["open_return"],
      can_cancel: false,
      can_retry: true,
      ...o,
    });
    const overviewWith = (items: unknown[]) => ({
      held: { total_paise: 0, count: 0, items: [] },
      disputes: [],
      transfers: {
        available: true,
        open_count: items.length,
        attention_count: 1,
        hold_alert_days: 20,
        items,
      },
      recon: { available: false },
    });
    it("lists transfers with state, age, the hold alert and what blocks the release, never a raw code", async () => {
      serve({
        admin_payments_alerts: () => new Error("forbidden"),
        admin_payments_overview: () =>
          overviewWith([
            transfer({ attention: "converse_guard", state: "unknown", can_retry: false }),
          ]),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Held and disputes" }));
      expect(await screen.findByText(/Outcome not known/)).toBeTruthy();
      expect(screen.getByText(/Nothing was reversed/)).toBeTruthy();
      expect(screen.getByText(/Held for 22 days/)).toBeTruthy();
      expect(screen.getByText(/open return/)).toBeTruthy();
      expect(screen.queryByText("converse_guard")).toBeNull();
      // an unknown outcome cannot be acknowledged away or retried from here
      expect(screen.queryByRole("button", { name: "Mark as looked at" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Try the release again" })).toBeNull();
    });
    it("retries a stuck release with a reason", async () => {
      serve({
        admin_payments_alerts: () => new Error("forbidden"),
        admin_payments_overview: () =>
          overviewWith([transfer({ attention: "release_failed", release_attempts: 3 })]),
        admin_transfer_retry_release: () => ({ transfer_id: "tr1", state: "created_on_hold" }),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Held and disputes" }));
      await user.click(await screen.findByRole("button", { name: "Try the release again" }));
      await user.type(screen.getByLabelText(/^Reason/), "partner confirmed");
      await user.click(screen.getAllByRole("button", { name: "Try the release again" }).at(-1)!);
      await waitFor(() => expect(calls("admin_transfer_retry_release")).toHaveLength(1));
      expect(calls("admin_transfer_retry_release")[0]![1]).toEqual({
        p_transfer_id: "tr1",
        p_reason: "partner confirmed",
      });
    });
    it("a planned transfer can be cancelled; the invalid_state answer is shown in words", async () => {
      serve({
        admin_payments_alerts: () => new Error("forbidden"),
        admin_payments_overview: () =>
          overviewWith([
            transfer({
              state: "planned",
              can_cancel: true,
              can_retry: false,
              blockers: [],
              hold_alert: false,
            }),
          ]),
        admin_transfer_cancel: () => new Error("invalid_state"),
      });
      const user = userEvent.setup();
      renderApp("/finance");
      await user.click(await screen.findByRole("tab", { name: "Held and disputes" }));
      await user.click(await screen.findByRole("button", { name: "Cancel this plan" }));
      const dialog = within(await screen.findByRole("alertdialog"));
      await user.type(dialog.getByLabelText(/^Reason/), "order dropped");
      await user.click(dialog.getByRole("button", { name: "Cancel transfer plan" }));
      await waitFor(() => expect(calls("admin_transfer_cancel")).toHaveLength(1));
      expect(
        await dialog.findByText("That is no longer possible. Refresh and check."),
      ).toBeTruthy();
      expect(screen.queryByText("invalid_state")).toBeNull();
    });
    it("maps route_managed to words and never shows the raw code", () => {
      expect(mapFinanceError(new Error("route_managed"))).toBe("routeManaged");
    });
  });
});
