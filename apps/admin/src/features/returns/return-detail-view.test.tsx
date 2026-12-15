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

  it("states that refunds are not built and shows no refund, QC, claim, partner or payout action", async () => {
    serve({ admin_return_detail: ok(detail()) });
    await open();
    expect(screen.getByText(/Refunds are not built yet\./)).toBeTruthy();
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
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
    expect(within(dialog).getByText("Write a reason of at least 3 characters.")).toBeTruthy();
    expect(calls("admin_return_decide")).toHaveLength(0);
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Photos are clear");
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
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
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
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
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
    expect(
      await screen.findByText("This return has already moved on. The page was refreshed."),
    ).toBeTruthy();
  });

  it("says not found for an unknown return", async () => {
    serve({ admin_return_detail: async () => ({ data: null, error: { message: "not_found" } }) });
    renderApp(`/returns/${RID}`);
    expect(await screen.findByText("This return was not found.")).toBeTruthy();
  });
});
