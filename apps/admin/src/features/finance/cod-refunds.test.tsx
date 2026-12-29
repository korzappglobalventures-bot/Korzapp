import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapFinanceError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const RETURN = "12370000-0000-4000-8000-000000000001";
const row = (over: Record<string, unknown> = {}) => ({
  return_id: RETURN,
  short_code: "R12370000",
  status: "to_pay",
  version: 0,
  created_at: "2026-12-29T10:00:00Z",
  order_no: "KZ-1001",
  seller_name: "Asha Crafts",
  amount_paise: 40000,
  destination: { kind: "upi", last4: "hdfc", ifsc: null, holder_name: null },
  refund: null,
  ...over,
});
const list = (items: unknown[], counts: Record<string, number> = {}) => ({
  counts,
  items,
  next: null,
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

async function open() {
  const user = userEvent.setup();
  renderApp("/finance");
  await user.click(await screen.findByRole("tab", { name: "COD refunds" }));
  return user;
}
const base = { admin_settlement_queue: () => ({ items: [], next: null }) };

describe("admin finance: COD refunds tab", () => {
  it("lists a refund with its amount and only the last four of the destination, and says nothing is posted", async () => {
    serve({ ...base, admin_cod_refund_queue: () => list([row()], { to_pay: 1 }) });
    await open();
    expect(await screen.findByText(/R12370000/)).toBeTruthy();
    expect(screen.getByText("UPI id ••••hdfc")).toBeTruthy();
    expect(
      screen.getByText(/Nothing here moves money and nothing is posted to the books/),
    ).toBeTruthy();
    expect(screen.getAllByText(/To approve/).length).toBeGreaterThan(0);
  });

  it("shows a bank destination by last four, IFSC and holder name", async () => {
    serve({
      ...base,
      admin_cod_refund_queue: () =>
        list([
          row({
            destination: {
              kind: "bank",
              last4: "9012",
              ifsc: "SBIN0001234",
              holder_name: "Ravi Kumar",
            },
          }),
        ]),
    });
    await open();
    expect(await screen.findByText("Bank account ••••9012, SBIN0001234, Ravi Kumar")).toBeTruthy();
  });

  it("says plainly when nothing is waiting", async () => {
    serve({ ...base, admin_cod_refund_queue: () => list([]) });
    await open();
    expect(await screen.findByText("No cash returns are waiting for a refund.")).toBeTruthy();
  });

  it("a refund waiting for the customer has no action", async () => {
    serve({
      ...base,
      admin_cod_refund_queue: () =>
        list([row({ status: "awaiting_destination", destination: null })]),
    });
    await open();
    expect(
      await screen.findByText("Waiting for the customer to say where to send the money."),
    ).toBeTruthy();
    expect(screen.getByText("Not given yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("approve sends the return, the decision and the version it loaded", async () => {
    serve({
      ...base,
      admin_cod_refund_queue: () => list([row({ version: 0 })]),
      admin_cod_refund_approve: () => ({ status: "approved" }),
    });
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Approve refund" }));
    await waitFor(() => expect(calls("admin_cod_refund_approve")).toHaveLength(1));
    expect(calls("admin_cod_refund_approve")[0]![1]).toEqual({
      p_return_id: RETURN,
      p_decision: "approve",
      p_reason: null,
      p_expected_version: 0,
    });
  });

  it("not approving needs a reason", async () => {
    serve({
      ...base,
      admin_cod_refund_queue: () => list([row()]),
      admin_cod_refund_approve: () => ({ status: "rejected" }),
    });
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "Do not approve" }));
    await user.click(screen.getAllByRole("button", { name: "Do not approve" }).at(-1)!);
    expect(calls("admin_cod_refund_approve")).toHaveLength(0);
    await user.type(screen.getByRole("textbox"), "Amount looks wrong");
    await user.click(screen.getAllByRole("button", { name: "Do not approve" }).at(-1)!);
    await waitFor(() => expect(calls("admin_cod_refund_approve")).toHaveLength(1));
    expect(calls("admin_cod_refund_approve")[0]![1]).toMatchObject({
      p_decision: "reject",
      p_reason: "Amount looks wrong",
    });
  });

  it("an approved refund can be started, recorded or marked as not sent", async () => {
    serve({
      ...base,
      admin_cod_refund_queue: () =>
        list([
          row({ status: "approved", version: 1, refund: { approved_at: "2026-12-29T11:00:00Z" } }),
        ]),
      admin_cod_refund_start: () => ({ status: "processing" }),
    });
    const user = await open();
    expect(await screen.findByRole("button", { name: "Record the transfer" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "It could not be sent" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "I am sending it now" }));
    await user.click(screen.getByRole("button", { name: "Start sending" }));
    await waitFor(() => expect(calls("admin_cod_refund_start")).toHaveLength(1));
    expect(calls("admin_cod_refund_start")[0]![1]).toEqual({ p_return_id: RETURN });
  });

  it("recording the transfer sends the method, the reference and the date", async () => {
    serve({
      ...base,
      admin_cod_refund_queue: () => list([row({ status: "processing", version: 2 })]),
      admin_cod_refund_record: () => ({ status: "paid" }),
    });
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "Record the transfer" }));
    await user.type(screen.getByLabelText(/Transfer reference/), "UTR123456");
    await user.click(screen.getByRole("button", { name: "Record transfer" }));
    await waitFor(() => expect(calls("admin_cod_refund_record")).toHaveLength(1));
    expect(calls("admin_cod_refund_record")[0]![1]).toMatchObject({
      p_return_id: RETURN,
      p_method: "upi",
      p_utr: "UTR123456",
    });
  });

  it("a paid refund shows how, the reference and that it is not booked yet", async () => {
    serve({
      ...base,
      admin_cod_refund_queue: () =>
        list([
          row({
            status: "paid",
            version: 3,
            refund: {
              paid_at: "2026-12-29T12:00:00Z",
              method: "upi",
              utr: "UTR123456",
              transfer_date: "2026-12-29",
              booked: false,
            },
          }),
        ]),
    });
    await open();
    expect(await screen.findByText(/UTR123456/)).toBeTruthy();
    expect(screen.getByText("Not posted to the books yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record the transfer" })).toBeNull();
  });

  it("the maker-checker and missing-destination refusals are shown in words", () => {
    expect(mapFinanceError(new Error("maker_checker"))).toBe("makerChecker");
    expect(mapFinanceError(new Error("destination_missing"))).toBe("destinationMissing");
    expect(mapFinanceError(new Error("duplicate_reference"))).toBe("duplicate");
  });
});
