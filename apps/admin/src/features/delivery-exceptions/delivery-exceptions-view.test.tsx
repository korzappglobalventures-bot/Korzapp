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
} from "../../test/supabase-mock";
import { calls, S1, queueItem, serve } from "./fixtures.test-helper";
import { mapExceptionError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

function tableRowFor(text: string): HTMLElement {
  const row = screen
    .getAllByText(text)
    .map((el) => el.closest("tr"))
    .find((tr): tr is HTMLTableRowElement => tr !== null);
  if (!row) throw new Error(`No table row found for text: ${text}`);
  return row;
}

describe("delivery exception error mapping", () => {
  it("maps server codes", () => {
    expect(mapExceptionError(new Error("invalid_state"))).toBe("invalidState");
    expect(mapExceptionError(new Error("mode_not_supported"))).toBe("modeNotSupported");
    expect(mapExceptionError(new Error("forbidden"))).toBe("forbidden");
    expect(mapExceptionError(new Error("not_found"))).toBe("notFound");
    expect(mapExceptionError(new Error("Failed to fetch"))).toBe("network");
  });
});

describe("DeliveryExceptionsView", () => {
  it("asks the server for both kinds by default and lists what comes back", async () => {
    serve({
      admin_delivery_exceptions_queue: () => ({
        items: [
          queueItem(),
          queueItem({
            shipment_id: "73000000-0000-7000-8000-000000000002",
            order_no: "KZ-100074",
            kind: "code_locked",
            reason: null,
            otp_attempts: 5,
            otp_max_attempts: 5,
          }),
        ],
        next: null,
      }),
    });
    renderApp("/delivery-exceptions");
    await screen.findByRole("heading", { name: "Delivery exceptions" });
    expect((await screen.findAllByText("KZ-100037")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("KZ-100074").length).toBeGreaterThan(0);
    expect(
      (calls("admin_delivery_exceptions_queue")[0]![1] as Record<string, unknown>).p_kind,
    ).toBeNull();
  });

  it("shows the seller's reason on a delivery_failed row and attempts on a code_locked row", async () => {
    serve({
      admin_delivery_exceptions_queue: () => ({
        items: [
          queueItem(),
          queueItem({
            shipment_id: "73000000-0000-7000-8000-000000000002",
            order_no: "KZ-100074",
            kind: "code_locked",
            reason: null,
            otp_attempts: 5,
            otp_max_attempts: 5,
          }),
        ],
        next: null,
      }),
    });
    renderApp("/delivery-exceptions");
    await screen.findAllByText("KZ-100037");
    expect(within(tableRowFor("KZ-100037")).getByText("Customer not at home")).toBeTruthy();
    expect(within(tableRowFor("KZ-100074")).getByText("5/5 wrong attempts")).toBeTruthy();
  });

  it("filters by kind via the filter links", async () => {
    serve({ admin_delivery_exceptions_queue: () => ({ items: [queueItem()], next: null }) });
    const user = userEvent.setup();
    const { router } = renderApp("/delivery-exceptions");
    await screen.findByRole("heading", { name: "Delivery exceptions" });
    await user.click(screen.getByRole("button", { name: "Code locked" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ kind: "code_locked" }));
    await waitFor(() =>
      expect(
        calls("admin_delivery_exceptions_queue").some(
          (c) => (c[1] as Record<string, unknown>).p_kind === "code_locked",
        ),
      ).toBe(true),
    );
  });

  it("pages with the server cursor", async () => {
    const cursor = { opened_at: "2026-12-12T10:00:00Z", shipment_id: S1 };
    serve({
      admin_delivery_exceptions_queue: (a) =>
        a.p_after
          ? {
              items: [
                queueItem({
                  shipment_id: "73000000-0000-7000-8000-000000000009",
                  order_no: "KZ-900009",
                }),
              ],
              next: null,
            }
          : { items: [queueItem()], next: cursor },
    });
    const user = userEvent.setup();
    renderApp("/delivery-exceptions");
    await screen.findAllByText("KZ-100037");
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect((await screen.findAllByText("KZ-900009")).length).toBeGreaterThan(0);
    expect(calls("admin_delivery_exceptions_queue").at(-1)![1]).toMatchObject({ p_after: cursor });
  });

  it("opening an exception's order number links to its detail route", async () => {
    serve({ admin_delivery_exceptions_queue: () => ({ items: [queueItem()], next: null }) });
    renderApp("/delivery-exceptions");
    await screen.findByRole("heading", { name: "Delivery exceptions" });
    const link = (await screen.findAllByRole("link", { name: /^Open exception for order/ }))[0]!;
    expect(link.getAttribute("href")).toBe(`/delivery-exceptions/${S1}`);
  });

  it("says so when there is nothing in the queue", async () => {
    serve({ admin_delivery_exceptions_queue: () => ({ items: [], next: null }) });
    renderApp("/delivery-exceptions");
    expect(await screen.findByText("No delivery exceptions right now.")).toBeTruthy();
  });

  it("shows a no-access message when the server refuses", async () => {
    serve({ admin_delivery_exceptions_queue: () => new Error("forbidden") });
    renderApp("/delivery-exceptions");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("names the table's scope without contradicting the courier and rider tabs", async () => {
    serve({ admin_delivery_exceptions_queue: () => ({ items: [queueItem()], next: null }) });
    renderApp("/delivery-exceptions");
    await screen.findAllByText("KZ-100037");
    expect(screen.getByText(/Courier and rider delivery have their own tabs/)).toBeTruthy();
    expect(screen.queryByText(/integrations first/)).toBeNull();
  });

  it("splits the page into Exceptions, Courier and Rider tabs kept in the URL", async () => {
    serve({
      admin_delivery_exceptions_queue: () => ({ items: [queueItem()], next: null }),
      admin_courier_overview: () => null,
      admin_courier_list: () => [],
    });
    const user = userEvent.setup();
    const { router } = renderApp("/delivery-exceptions");
    await screen.findAllByText("KZ-100037");
    expect(screen.getByRole("tab", { name: "Exceptions" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    await user.click(screen.getByRole("tab", { name: "Courier" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: "courier" }));
    expect(await screen.findByRole("heading", { name: "Courier delivery" })).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Delivery exceptions" })).toBeNull();
  });
});
