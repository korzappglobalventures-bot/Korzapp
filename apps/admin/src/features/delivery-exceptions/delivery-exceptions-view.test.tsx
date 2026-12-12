import { screen, within } from "@testing-library/react";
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

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  supabaseMock.rpc.mockImplementation(async (name) =>
    name === "holds_permission" ? { data: true, error: null } : { data: null, error: null },
  );
});

describe("DeliveryExceptionsView", () => {
  it("lists the mock exceptions as a table with order, mode, exception and resolution", async () => {
    renderApp("/delivery-exceptions");
    await screen.findByRole("heading", { name: "Delivery exceptions" });
    expect(screen.getAllByText(/KZ-/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Open").length).toBeGreaterThan(0);
  });

  it("filters by exception kind via the filter links", async () => {
    const user = userEvent.setup();
    const { router } = renderApp("/delivery-exceptions");
    await screen.findByRole("heading", { name: "Delivery exceptions" });
    await user.click(screen.getByRole("link", { name: "Lost in transit" }));
    expect(router.state.location.search).toEqual({ kind: "lost_in_transit" });
    const rows = screen.getAllByRole("row").slice(1); // skip the header row
    for (const row of rows) {
      expect(within(row).getByText("Lost in transit")).toBeTruthy();
    }
  });

  it("paginates with Previous/Next and shows the current count", async () => {
    const user = userEvent.setup();
    renderApp("/delivery-exceptions");
    await screen.findByRole("heading", { name: "Delivery exceptions" });
    expect(screen.getByText("Showing 10 of 23")).toBeTruthy();
    await user.click(screen.getByRole("link", { name: "Next" }));
    await screen.findByText("Showing 20 of 23");
  });

  it("opening an exception's order number links to its detail route", async () => {
    renderApp("/delivery-exceptions");
    await screen.findByRole("heading", { name: "Delivery exceptions" });
    const link = screen.getAllByRole("link", { name: /^Open exception for order/ })[0]!;
    expect(link.getAttribute("href")).toMatch(/^\/delivery-exceptions\/exc-\d{4}$/);
  });

  it("says so when a filtered kind has no matches on a page past the end", async () => {
    renderApp("/delivery-exceptions?kind=lost_in_transit&page=5");
    expect(await screen.findByText("No exceptions of this kind right now.")).toBeTruthy();
  });
});
