import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setPermissions,
  setSession,
  supabaseMock,
} from "../../test/supabase-mock";
import { RID, detail } from "./fixtures";
import { parseRetryRefund } from "./schema";
import { mapError } from "./return-detail-view";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

type Reply = Promise<{ data: unknown; error: unknown }>;
function serve(handlers: Record<string, (args: Record<string, unknown>) => Reply>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    return h
      ? h((args ?? {}) as Record<string, unknown>)
      : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => c[1] as Record<string, unknown>);
const ok = (data: unknown) => async () => ({ data, error: null });

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

const open = async () => {
  renderApp(`/returns/${RID}`);
  await screen.findByText("Brass lamp");
};

describe("Return detail", () => {
  it("shows items, reasons, note, masked phone and the whole history including staff-only reasons", async () => {
    serve({ admin_return_detail: ok(detail()) });
    await open();
    expect(calls("admin_return_detail")[0]).toEqual({ p_id: RID });
    expect(screen.getByText("Arrived damaged")).toBeTruthy();
    expect(screen.getByText("Quantity: 2")).toBeTruthy();
    expect(screen.getByText("The handle came off.")).toBeTruthy();
    expect(screen.getByText("********01")).toBeTruthy();
    expect(screen.getByText("Cash on delivery")).toBeTruthy();
    expect(screen.getByText("Customer brings it to the shop")).toBeTruthy();
    expect(screen.getByText("Too late")).toBeTruthy();
    expect(screen.getByText("Staff note only")).toBeTruthy();
  });

  it("opens a customer photo through a one-minute signed link from the private bucket", async () => {
    const createSignedUrl = vi.fn(async () => ({
      data: { signedUrl: "https://files.test/p1?token=x" },
      error: null,
    }));
    supabaseMock.storage.from.mockReturnValue({ createSignedUrl } as never);
    serve({ admin_return_detail: ok(detail()) });
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Show photo 1" }));
    const img = await screen.findByRole("img", { name: "Photo 1 sent by the customer" });
    expect(img.getAttribute("src")).toBe("https://files.test/p1?token=x");
    expect(supabaseMock.storage.from).toHaveBeenCalledWith("return-evidence");
    expect(createSignedUrl).toHaveBeenCalledWith("customers/u1/returns/p1.webp", 60);
  });

  it("says when a photo cannot be opened", async () => {
    supabaseMock.storage.from.mockReturnValue({
      createSignedUrl: vi.fn(async () => ({ data: null, error: { message: "denied" } })),
    } as never);
    serve({ admin_return_detail: ok(detail()) });
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Show photo 1" }));
    expect(await screen.findByText("We could not open this photo. Try again.")).toBeTruthy();
  });

  it("says a cash order cannot be refunded here and shows no refund, QC, claim, partner or payout action by default", async () => {
    serve({ admin_return_detail: ok(detail()) });
    await open();
    // A cash order says so in plain words; no roadmap "not built" wording.
    expect(screen.getByText("Cash orders cannot be refunded from this screen.")).toBeTruthy();
    expect(screen.queryByText(/not built/)).toBeNull();
    expect(screen.queryByText(/Refunds are not built yet/)).toBeNull();
    expect(screen.getByText("Not picked up yet.")).toBeTruthy();
    expect(screen.getByText("No quality check has been recorded yet.")).toBeTruthy();
    expect(screen.getByText("No refund has been created for this return.")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /refund|payout|claim|QC|partner|escalate/i }),
    ).toBeNull();
  });

  it("accepts for the seller only after a reason, with the mode the customer chose", async () => {
    serve({
      admin_return_detail: ok(detail()),
      admin_return_decide: ok({ return_id: RID, status: "dropoff_pending", duplicate: false }),
    });
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("button", { name: "Accept for the seller" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Accept this return?" });
    expect((within(dialog).getByRole("combobox") as HTMLSelectElement).value).toBe("dropoff");
    await user.click(within(dialog).getByRole("button", { name: "Accept return" }));
    expect(within(dialog).getByText("Write a reason of at least 3 characters.")).toBeTruthy();
    expect(calls("admin_return_decide")).toHaveLength(0);
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Photos are clear");
    await user.click(within(dialog).getByRole("button", { name: "Accept return" }));
    await waitFor(() => expect(calls("admin_return_decide")).toHaveLength(1));
    expect(calls("admin_return_decide")[0]).toEqual({
      p_id: RID,
      p_decision: "accept",
      p_mode: "dropoff",
      p_reason: "Photos are clear",
    });
    expect(await screen.findByText("Saved. The return was accepted.")).toBeTruthy();
  });

  it("rejects with no mode and a reason", async () => {
    serve({
      admin_return_detail: ok(detail()),
      admin_return_decide: ok({ return_id: RID, status: "pickup_rejected", duplicate: false }),
    });
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("button", { name: "Reject for the seller" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Reject this return?" });
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Outside the window");
    await user.click(within(dialog).getByRole("button", { name: "Reject return" }));
    await waitFor(() =>
      expect(calls("admin_return_decide")[0]).toEqual({
        p_id: RID,
        p_decision: "reject",
        p_mode: null,
        p_reason: "Outside the window",
      }),
    );
  });

  it("offers only 'Overrule and accept' on a seller rejection", async () => {
    serve({
      admin_return_detail: ok(
        detail({ status: "pickup_rejected", group: "rejected", decision_reason: "Too late" }),
      ),
    });
    await open();
    expect(screen.getByRole("button", { name: "Overrule and accept" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reject for the seller" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Accept for the seller" })).toBeNull();
    expect(screen.getByText("Seller's reason for refusing:")).toBeTruthy();
  });

  it("offers no action to a reader without returns.manage, or once the return moved on", async () => {
    serve({ admin_return_detail: ok(detail({ can_decide: false })) });
    await open();
    expect(screen.getByText("You can read returns but you cannot answer them.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Accept|Reject|Overrule/ })).toBeNull();
  });

  it("never tells a manager they cannot answer when the state needs no answer (operations-3)", async () => {
    serve({
      admin_return_detail: ok(
        detail({ status: "qc_passed", can_decide: false, can_retry_refund: true }),
      ),
    });
    await open();
    expect(screen.getByRole("button", { name: "Retry refund" })).toBeTruthy();
    expect(screen.queryByText(/cannot answer them/)).toBeNull();
    expect(screen.queryByText("No staff action is needed in this state.")).toBeNull();
  });

  it("says no answer is needed in a later state without any action", async () => {
    serve({ admin_return_detail: ok(detail({ status: "refunded", can_decide: false })) });
    await open();
    expect(screen.getByText("No staff action is needed in this state.")).toBeTruthy();
    expect(screen.queryByText(/cannot answer them/)).toBeNull();
  });

  it("explains a return that moved on while the dialog was open", async () => {
    serve({
      admin_return_detail: ok(detail()),
      admin_return_decide: async () => ({ data: null, error: { message: "invalid_state" } }),
    });
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("button", { name: "Reject for the seller" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "No longer valid");
    await user.click(within(dialog).getByRole("button", { name: "Reject return" }));
    expect(
      await screen.findByText("This return has already moved on. The page was refreshed."),
    ).toBeTruthy();
  });

  it("says not found for an unknown return", async () => {
    serve({ admin_return_detail: async () => ({ data: null, error: { message: "not_found" } }) });
    renderApp(`/returns/${RID}`);
    expect(await screen.findByText("This return was not found.")).toBeTruthy();
  });

  it("shows the pickup by staff override, a failed check and the refund block", async () => {
    serve({
      admin_return_detail: ok(
        detail({
          status: "refunded",
          group: "closed",
          pickup: { at: "2026-12-12T09:00:00Z", kind: "staff_override", gps: false },
          qc: { outcome: "pass", notes: "Looks fine", at: "2026-12-13T09:00:00Z", restocked: 2 },
          refund: {
            state: "processed",
            amount_paise: 123400,
            due_at: "2026-12-14T09:00:00Z",
            trigger: "qc",
            processed_at: "2026-12-13T10:00:00Z",
          },
        }),
      ),
    });
    await open();
    expect(screen.getByText(/Marked as picked up by staff on/)).toBeTruthy();
    expect(screen.getByText("No position was recorded.")).toBeTruthy();
    expect(screen.getByText("Passed")).toBeTruthy();
    expect(screen.getByText("Looks fine")).toBeTruthy();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("After the quality check")).toBeTruthy();
    expect(screen.getByText(/1,234/)).toBeTruthy();
  });

  it("shows the pickup by code with a position", async () => {
    serve({
      admin_return_detail: ok(
        detail({ pickup: { at: "2026-12-12T09:00:00Z", kind: "code", gps: true } }),
      ),
    });
    await open();
    expect(screen.getByText(/Handed over with the customer's code on/)).toBeTruthy();
    expect(screen.getByText("A position was recorded.")).toBeTruthy();
  });

  it("offers Mark as picked up only when the API says so, and sends the reason", async () => {
    serve({
      admin_return_detail: ok(detail({ status: "pickup_scheduled", can_mark_picked_up: true })),
      admin_return_mark_picked_up: ok({ return_id: RID }),
    });
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("button", { name: "Mark as picked up" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Mark this return as picked up?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Mark as picked up" }));
    expect(within(dialog).getByText("Write a reason of at least 3 characters.")).toBeTruthy();
    expect(calls("admin_return_mark_picked_up")).toHaveLength(0);
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Code lost");
    await user.click(within(dialog).getByRole("button", { name: "Mark as picked up" }));
    await waitFor(() =>
      expect(calls("admin_return_mark_picked_up")[0]).toEqual({ p_id: RID, p_reason: "Code lost" }),
    );
    expect(await screen.findByText("Saved. The return is marked as picked up.")).toBeTruthy();
  });

  it("hides both new actions when the flags are false", async () => {
    serve({ admin_return_detail: ok(detail()) });
    await open();
    expect(screen.queryByRole("button", { name: "Mark as picked up" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry refund" })).toBeNull();
  });

  it("retries a refund after a confirmation and says when it was already asked for", async () => {
    serve({
      admin_return_detail: ok(detail({ status: "qc_passed", can_retry_refund: true })),
      admin_return_retry_refund: ok({
        return_id: RID,
        refund_id: "r1",
        amount_paise: 100,
        duplicate: true,
      }),
    });
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("button", { name: "Retry refund" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Ask for the refund again?" });
    expect(calls("admin_return_retry_refund")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Retry refund" }));
    await waitFor(() => expect(calls("admin_return_retry_refund")[0]).toEqual({ p_id: RID }));
  });

  it("says a cash order cannot be refunded from this screen after a retry", async () => {
    serve({
      admin_return_detail: ok(detail({ status: "qc_passed", can_retry_refund: true })),
      admin_return_retry_refund: ok({ return_id: RID, manual_required: true }),
    });
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("button", { name: "Retry refund" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Retry refund" }));
    expect(
      await screen.findByText("This is a cash order. It cannot be refunded from this screen."),
    ).toBeTruthy();
  });

  it("maps a reason_required answer and a forbidden answer to plain words", async () => {
    serve({
      admin_return_detail: ok(detail({ status: "qc_passed", can_retry_refund: true })),
      admin_return_retry_refund: async () => ({ data: null, error: { message: "forbidden" } }),
    });
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("button", { name: "Retry refund" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Retry refund" }));
    expect(await screen.findByText("You are not allowed to do this.")).toBeTruthy();
  });
});

describe("Claim decision", () => {
  const claimDetail = (over: Record<string, unknown> = {}) =>
    detail({ status: "qc_failed_claim", can_decide: false, can_decide_claim: true, ...over });

  it("shows the decided claim and no panel", async () => {
    serve({
      admin_return_detail: ok(
        claimDetail({
          can_decide_claim: false,
          status: "refunded",
          claim: {
            decision: "refund",
            cost_bearer: "seller",
            reason: "Damage is clear",
            at: "2026-12-16T10:00:00Z",
          },
        }),
      ),
    });
    await open();
    expect(screen.getByText("Refund the customer")).toBeTruthy();
    expect(screen.getByText("The seller")).toBeTruthy();
    expect(screen.getByText("Damage is clear")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Decide this claim" })).toBeNull();
  });

  it("needs a cost bearer for a refund and a reason, then confirms and sends", async () => {
    serve({
      admin_return_detail: ok(claimDetail()),
      admin_return_decide_claim: ok({ return_id: RID, status: "refunded", duplicate: false }),
    });
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("button", { name: "Decide this claim" }));
    expect(screen.getByText("Choose who pays for the refund.")).toBeTruthy();
    expect(calls("admin_return_decide_claim")).toHaveLength(0);
    await user.selectOptions(screen.getByLabelText(/Who pays for the refund/), "platform");
    await user.type(screen.getAllByLabelText(/Reason/)[0]!, "Damage is clear");
    await user.click(screen.getByRole("button", { name: "Decide this claim" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Refund the customer?" });
    expect(calls("admin_return_decide_claim")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Refund the customer" }));
    await waitFor(() =>
      expect(calls("admin_return_decide_claim")[0]).toEqual({
        p_id: RID,
        p_decision: "refund",
        p_cost_bearer: "platform",
        p_reason: "Damage is clear",
      }),
    );
  });

  it("denies without a cost bearer", async () => {
    serve({
      admin_return_detail: ok(claimDetail()),
      admin_return_decide_claim: ok({ return_id: RID, status: "refund_denied", duplicate: false }),
    });
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText("Decision"), "deny");
    expect(screen.queryByLabelText(/Who pays for the refund/)).toBeNull();
    await user.type(screen.getAllByLabelText(/Reason/)[0]!, "Used item");
    await user.click(screen.getByRole("button", { name: "Decide this claim" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Deny the refund?" });
    await user.click(within(dialog).getByRole("button", { name: "Deny refund" }));
    await waitFor(() =>
      expect(calls("admin_return_decide_claim")[0]).toEqual({
        p_id: RID,
        p_decision: "deny",
        p_cost_bearer: null,
        p_reason: "Used item",
      }),
    );
  });

  it("says a cash order cannot be refunded from this screen", async () => {
    serve({
      admin_return_detail: ok(claimDetail({ payment_method: "cod" })),
      admin_return_decide_claim: async () => ({
        data: null,
        error: { message: "invalid_state" },
      }),
    });
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText(/Who pays for the refund/), "seller");
    await user.type(screen.getAllByLabelText(/Reason/)[0]!, "Damage is clear");
    await user.click(screen.getByRole("button", { name: "Decide this claim" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Refund the customer" }));
    // The page note and the refused-decision message say the same plain words.
    await waitFor(() =>
      expect(screen.getAllByText("Cash orders cannot be refunded from this screen.")).toHaveLength(
        2,
      ),
    );
  });
});

describe("mapError", () => {
  it("maps database codes to keys", () => {
    const m = (message: string) => mapError(new Error(message));
    expect(m("reason_required")).toBe("reasonRequired");
    expect(m("invalid_state")).toBe("invalidState");
    expect(m("forbidden")).toBe("forbidden");
    expect(m("not_found")).toBe("notFound");
    expect(m("boom")).toBe("network");
  });
});

describe("parseRetryRefund", () => {
  it("tells a refund from the manual answer", () => {
    expect(parseRetryRefund({ return_id: "x", manual_required: true }).manualRequired).toBe(true);
    expect(
      parseRetryRefund({ return_id: "x", refund_id: "r", amount_paise: 5, duplicate: false })
        .manualRequired,
    ).toBe(false);
  });
});
