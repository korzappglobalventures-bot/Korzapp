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

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const ORDER_ID = "c0ffee00-0000-7000-8000-000000000001";

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  supabaseMock.rpc.mockImplementation(async (name) =>
    name === "holds_permission" ? { data: true, error: null } : { data: null, error: null },
  );
});

describe("OrderDetailView", () => {
  it("renders the order summary, customer, shipping and price breakup from the preview fixture", async () => {
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText(/KZ-/);
    expect(screen.getByText("Customer")).toBeTruthy();
    expect(screen.getByText("Shipping address")).toBeTruthy();
    expect(screen.getByText("Price breakup")).toBeTruthy();
    expect(screen.getByText("Items subtotal")).toBeTruthy();
    expect(screen.getByText("Grand total")).toBeTruthy();
    expect(
      screen.getByText("Preview data for this screen. Nothing here is saved yet."),
    ).toBeTruthy();
  });

  it("shows the timeline with Placed always reached", async () => {
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("Order timeline");
    const placedRow = screen.getByText("Placed").closest("li")!;
    expect(within(placedRow).queryByText("Not yet reached")).toBeNull();
  });

  it("closing the sheet navigates back to the orders list", async () => {
    const { router } = renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText("Overrides");
    await userEvent.setup().click(screen.getByRole("button", { name: "Back to orders" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/orders"));
  });

  it("force cancel requires a reason, then cancels the order and records it in history", async () => {
    const user = userEvent.setup();
    renderApp(`/orders/${ORDER_ID}`);
    await user.click(await screen.findByRole("button", { name: "Force cancel" }));
    expect(screen.getByText("Force cancel this order?")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await user.type(
      screen.getByLabelText(/Reason for this override/),
      "Customer requested by phone",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.queryByText("Force cancel this order?")).toBeNull());
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByText((text) => text.includes("Order force-cancelled"))).toBeTruthy();
    expect(screen.getByText((text) => text.includes("Customer requested by phone"))).toBeTruthy();
  });

  it("fix address collects the new address, then confirms with a reason before applying it", async () => {
    const user = userEvent.setup();
    renderApp(`/orders/${ORDER_ID}`);
    await user.click(await screen.findByRole("button", { name: "Fix address" }));

    const line1 = screen.getByLabelText(/Address line 1/);
    await user.clear(line1);
    await user.type(line1, "221B Baker Street");
    await user.clear(screen.getByLabelText(/City/));
    await user.type(screen.getByLabelText(/City/), "Lucknow");
    await user.clear(screen.getByLabelText(/State/));
    await user.type(screen.getByLabelText(/State/), "Uttar Pradesh");
    await user.clear(screen.getByLabelText(/PIN code/));
    await user.type(screen.getByLabelText(/PIN code/), "226001");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Save this address?")).toBeTruthy();
    await user.type(
      screen.getByLabelText(/Reason for this override/),
      "Customer gave a wrong flat number",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("221B Baker Street")).toBeTruthy());
    expect(screen.getByText("Lucknow, Uttar Pradesh")).toBeTruthy();
    expect(screen.getByText((text) => text.includes("Shipping address updated"))).toBeTruthy();
  });

  it("override delivery mode picks a new mode, then confirms with a reason before applying it", async () => {
    const user = userEvent.setup();
    renderApp(`/orders/${ORDER_ID}`);
    await user.click(await screen.findByRole("button", { name: "Override delivery mode" }));

    await user.selectOptions(screen.getByLabelText("Delivery mode"), "COURIER");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Change delivery mode to Courier?")).toBeTruthy();
    await user.type(
      screen.getByLabelText(/Reason for this override/),
      "Hyperlocal partner unavailable",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(
        screen.getByText((text) => text.includes("Delivery mode changed to Courier")),
      ).toBeTruthy(),
    );
  });

  it("override status picks a new status, then confirms with a reason before applying it", async () => {
    const user = userEvent.setup();
    renderApp(`/orders/${ORDER_ID}`);
    await user.click(await screen.findByRole("button", { name: "Override status" }));

    await user.selectOptions(screen.getByLabelText("New status"), "closed");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Set status to Closed?")).toBeTruthy();
    await user.type(
      screen.getByLabelText(/Reason for this override/),
      "Dispute resolved outside the app",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(screen.getByText((text) => text.includes("Status changed to Closed"))).toBeTruthy(),
    );
  });
});
