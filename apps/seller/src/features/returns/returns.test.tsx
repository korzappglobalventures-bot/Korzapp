import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapReturnsError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56800000-0000-7000-8000-000000000001";
const RET = "a1210000-0000-7000-8000-000000000001";

const row = (over: Record<string, unknown> = {}) => ({
  return_id: RET,
  short_code: "RA1210000",
  status: "return_requested",
  group: "needs_answer",
  created_at: "2026-12-15T10:00:00Z",
  customer_choice: "pickup",
  order_no: "KZ-2001",
  item_count: 2,
  has_fault: true,
  ...over,
});
const listPage = (
  items: unknown[],
  next: unknown = null,
  counts: Record<string, number> = { needs_answer: items.length },
) => ({ items, counts, next });

const detail = (over: Record<string, unknown> = {}) => ({
  return_id: RET,
  short_code: "RA1210000",
  status: "return_requested",
  group: "needs_answer",
  created_at: "2026-12-15T10:00:00Z",
  order_no: "KZ-2001",
  shipment_id: "5a000000-0000-7000-8000-000000000001",
  customer_choice: "pickup",
  pickup_by: null,
  customer_note: "The lid is cracked",
  window_ends_at: "2026-12-22T10:00:00Z",
  decision_reason: null,
  can_answer: true,
  pickup_address: null,
  lines: [
    {
      order_item_id: "i1",
      title: "Blue Pot",
      qty: 2,
      reason_code: "damaged",
      reason_kind: "fault",
      reason: { en: "Arrived damaged", hi: "टूटा हुआ आया" },
    },
  ],
  events: [
    { at: "2026-12-15T10:00:00Z", status: "return_requested", by: "customer", reason: null },
  ],
  photos: ["customers/u1/returns/p1.webp"],
  ...over,
});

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
const createSignedUrl = vi.fn();

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  createSignedUrl.mockReset();
  createSignedUrl.mockImplementation(async (p: string) => ({
    data: { signedUrl: `https://signed.test/${p}?t=1` },
    error: null,
  }));
  supabaseMock.storage.from.mockReturnValue({ createSignedUrl } as never);
});

describe("returns errors", () => {
  it("maps server codes", () => {
    expect(mapReturnsError(new Error("invalid_state"))).toBe("invalidState");
    expect(mapReturnsError(new Error("reason_required"))).toBe("reasonRequired");
    expect(mapReturnsError(new Error("not_found"))).toBe("notFound");
    expect(mapReturnsError(new Error("not_authenticated"))).toBe("forbidden");
    expect(mapReturnsError(new Error("invalid_input"))).toBe("invalid");
    expect(mapReturnsError(new Error("canceling statement due to lock timeout"))).toBe("busy");
    expect(mapReturnsError(new Error("Failed to fetch"))).toBe("network");
    expect(mapReturnsError(new Error("weird"))).toBe("unknown");
  });
});

describe("seller returns list", () => {
  it("starts on the group that needs an answer, shows counts, and switches group", async () => {
    serve({
      seller_returns: (a) =>
        a.p_group === "closed"
          ? listPage(
              [
                row({
                  status: "refunded",
                  group: "closed",
                  return_id: "r2",
                  short_code: "RCLOSED",
                }),
              ],
              null,
              {
                needs_answer: 1,
                closed: 1,
              },
            )
          : listPage([row()], null, { needs_answer: 1, closed: 1 }),
    });
    const user = userEvent.setup();
    renderApp("/returns");
    expect((await screen.findAllByText(/RA1210000/)).length).toBeGreaterThan(0);
    expect(calls("seller_returns")[0]![1]).toEqual({
      p_group: "needs_answer",
      p_limit: 20,
      p_after_at: null,
      p_after_id: null,
    });
    expect(screen.getAllByText("Order KZ-2001", { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Fault reported/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Needs your answer.*1/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Closed.*1/ }));
    expect((await screen.findAllByText(/RCLOSED/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Refunded").length).toBeGreaterThan(0);
  });

  it("keeps the chosen group in the address, so Back and a reload land on it", async () => {
    serve({ seller_returns: () => listPage([], null, {}) });
    const user = userEvent.setup();
    const { router } = renderApp("/returns?group=closed");
    await waitFor(() =>
      expect(calls("seller_returns")[0]![1]).toMatchObject({ p_group: "closed" }),
    );
    expect(
      (await screen.findByRole("button", { name: /Closed/ })).getAttribute("aria-pressed"),
    ).toBe("true");
    await user.click(screen.getByRole("button", { name: /In progress/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({ group: "in_progress" }));
  });

  it("pages with the cursor the server gave", async () => {
    serve({
      seller_returns: (a) =>
        a.p_after_id
          ? listPage([row({ return_id: "r9", short_code: "RPAGE2" })])
          : listPage([row()], { at: "2026-12-15T10:00:00Z", id: RET }),
    });
    const user = userEvent.setup();
    renderApp("/returns");
    expect((await screen.findAllByText(/RA1210000/)).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect((await screen.findAllByText(/RPAGE2/)).length).toBeGreaterThan(0);
    expect(calls("seller_returns")[1]![1]).toMatchObject({
      p_after_at: "2026-12-15T10:00:00Z",
      p_after_id: RET,
    });
  });

  it("says so when nothing is waiting, and when the list cannot load", async () => {
    serve({ seller_returns: () => listPage([], null, {}) });
    renderApp("/returns");
    expect(await screen.findByText("No return requests are waiting for your answer.")).toBeTruthy();
  });

  it("shows a retry state on a failed load", async () => {
    serve({ seller_returns: () => new Error("boom") });
    renderApp("/returns");
    expect(await screen.findByText("Could not load your returns")).toBeTruthy();
  });

  it("is reachable from More", async () => {
    serve({});
    const user = userEvent.setup();
    const { router } = renderApp("/more");
    await user.click(await screen.findByRole("link", { name: /Answer customer return requests/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
  });
});

describe("seller return detail", () => {
  it("shows items, reason, note, photo through a signed link, and timeline, with no price or phone", async () => {
    serve({ seller_return_detail: () => detail() });
    renderApp(`/returns/${RET}`);
    expect(await screen.findByText(/Blue Pot/)).toBeTruthy();
    expect(screen.getByText(/Arrived damaged/)).toBeTruthy();
    expect(screen.getByText("The lid is cracked")).toBeTruthy();
    const img = (await screen.findByAltText("Return photo 1")) as HTMLImageElement;
    expect(img.src).toBe("https://signed.test/customers/u1/returns/p1.webp?t=1");
    expect(supabaseMock.storage.from).toHaveBeenCalledWith("return-evidence");
    expect(createSignedUrl).toHaveBeenCalledWith("customers/u1/returns/p1.webp", 60);
    expect(screen.getByText("What happened")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/₹|\+91|phone/i);
    // before an answer the pickup address is not shown
    expect(screen.queryByText("Pickup address")).toBeNull();
    expect(screen.getByText("The pickup address is shown after you accept a pickup.")).toBeTruthy();
  });

  it("shows the pickup address after acceptance and hides the answer panel", async () => {
    serve({
      seller_return_detail: () =>
        detail({
          status: "pickup_scheduled",
          can_answer: false,
          pickup_address: { name: "Asha", line1: "12 Lake Rd", city: "Indore", pincode: "452001" },
        }),
    });
    renderApp(`/returns/${RET}`);
    expect(await screen.findByText("Pickup address")).toBeTruthy();
    expect(screen.getByText("12 Lake Rd")).toBeTruthy();
    expect(screen.getByText("Indore 452001")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept return" })).toBeNull();
  });

  it("shows the staff claim decision as read-only text", async () => {
    serve({
      seller_return_detail: () =>
        detail({
          status: "refunded",
          can_answer: false,
          claim: {
            decision: "refund",
            cost_bearer: "platform",
            reason: "Photo shows damage",
            at: "2026-12-16T10:00:00Z",
          },
        }),
    });
    renderApp(`/returns/${RET}`);
    expect(
      await screen.findByText(
        "Staff decided to refund the customer. Korzapp bears the cost, so you are not charged.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Reason given: Photo shows damage")).toBeTruthy();
  });

  it("says when a photo cannot be opened, and lets the seller reload it", async () => {
    createSignedUrl.mockImplementationOnce(async () => ({ data: null, error: { message: "x" } }));
    serve({ seller_return_detail: () => detail() });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    expect(await screen.findByAltText("Return photo 1")).toBeTruthy();
  });

  it("explains an unknown return", async () => {
    serve({ seller_return_detail: () => new Error("not_found") });
    renderApp(`/returns/${RET}`);
    expect(await screen.findByText("This return was not found.")).toBeTruthy();
  });

  it("accepts as the customer chose, after a confirmation", async () => {
    serve({
      seller_return_detail: () => detail(),
      seller_accept_return: () => ({
        return_id: RET,
        status: "pickup_scheduled",
        duplicate: false,
      }),
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.click(await screen.findByRole("button", { name: "Accept return" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(calls("seller_accept_return")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Accept return" }));
    await waitFor(() => expect(calls("seller_accept_return")).toHaveLength(1));
    expect(calls("seller_accept_return")[0]![1]).toEqual({ p_id: RET, p_mode: "pickup" });
  });

  it("accepts as a drop-off when the seller picks that mode", async () => {
    serve({
      seller_return_detail: () => detail(),
      seller_accept_return: () => ({ return_id: RET, status: "dropoff_pending", duplicate: false }),
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.click(
      await screen.findByRole("radio", { name: /The customer brings it to my store/ }),
    );
    await user.click(screen.getByRole("button", { name: "Accept return" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Accept return" }),
    );
    await waitFor(() => expect(calls("seller_accept_return")).toHaveLength(1));
    expect(calls("seller_accept_return")[0]![1]).toEqual({ p_id: RET, p_mode: "dropoff" });
  });

  it("will not reject without a reason of 3 to 300 characters", async () => {
    serve({ seller_return_detail: () => detail() });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.click(await screen.findByRole("button", { name: "Reject return" }));
    await user.type(screen.getByLabelText(/Why are you rejecting it/), "no");
    await user.click(screen.getByRole("button", { name: "Continue to reject" }));
    expect(await screen.findByText("Write between 3 and 300 characters.")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(calls("seller_reject_return")).toHaveLength(0);
  });

  it("rejects with the reason after a confirmation", async () => {
    serve({
      seller_return_detail: () => detail(),
      seller_reject_return: () => ({ return_id: RET, status: "pickup_rejected", duplicate: false }),
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.click(await screen.findByRole("button", { name: "Reject return" }));
    await user.type(screen.getByLabelText(/Why are you rejecting it/), "Window is over");
    await user.click(screen.getByRole("button", { name: "Continue to reject" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Window is over")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Reject return" }));
    await waitFor(() => expect(calls("seller_reject_return")).toHaveLength(1));
    expect(calls("seller_reject_return")[0]![1]).toEqual({ p_id: RET, p_reason: "Window is over" });
  });

  it("shows a plain-words answer when the return was already answered", async () => {
    serve({
      seller_return_detail: () => detail(),
      seller_accept_return: () => new Error("invalid_state"),
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.click(await screen.findByRole("button", { name: "Accept return" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Accept return" }),
    );
    expect(
      await screen.findByText(
        "This return was already answered or has changed. Reload to see where it stands.",
      ),
    ).toBeTruthy();
  });
});

describe("return notifications", () => {
  it("shows return_new and return_update with readable text and opens the return", async () => {
    supabaseMock.rpc.mockImplementation(async (name, args) => {
      if (name === "current_seller_ids") return { data: [SELLER], error: null };
      if (name === "my_notifications") {
        const a = (args ?? {}) as { p_limit?: number };
        const items = [
          {
            id: "n1",
            kind: "return_new",
            entity_type: "return",
            entity_id: RET,
            params: { short_code: "RA1210000" },
            created_at: "2026-12-15T10:00:00Z",
            read: true,
          },
          {
            id: "n2",
            kind: "return_update",
            entity_type: "return",
            entity_id: RET,
            params: { short_code: "RA1210000" },
            created_at: "2026-12-15T11:00:00Z",
            read: true,
          },
        ];
        return {
          data: { items: a.p_limit === 1 ? [] : items, next: null, unread_count: 0 },
          error: null,
        };
      }
      if (name === "seller_return_detail") return { data: detail(), error: null };
      return { data: null, error: { message: "unexpected rpc " + name } };
    });
    const user = userEvent.setup();
    const { router } = renderApp("/notifications");
    expect(await screen.findByText("Return RA1210000 updated")).toBeTruthy();
    await user.click(await screen.findByText("New return request RA1210000"));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/returns/${RET}`));
  });
});
