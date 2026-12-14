import { screen } from "@testing-library/react";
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

describe("ReturnsView", () => {
  it("lists the mock returns as a table with order, seller, customer and status", async () => {
    renderApp("/returns");
    await screen.findByRole("heading", { name: "Returns, disputes and claims" });
    expect(screen.getAllByText(/ORD-/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Return requested").length).toBeGreaterThan(0);
  });

  it("filters by state via the filter links, showing only that bucket's rows", async () => {
    const user = userEvent.setup();
    const { router } = renderApp("/returns");
    await screen.findByRole("heading", { name: "Returns, disputes and claims" });
    await user.click(screen.getByRole("link", { name: "Claim open" }));
    expect(router.state.location.search).toEqual({ filter: "claim_open" });
    const rows = screen.getAllByRole("row").slice(1); // skip the header row
    expect(rows).toHaveLength(2);
  });

  it("paginates with Previous/Next and shows the current count", async () => {
    const user = userEvent.setup();
    renderApp("/returns");
    await screen.findByRole("heading", { name: "Returns, disputes and claims" });
    expect(screen.getByText("Showing 10 of 24")).toBeTruthy();
    await user.click(screen.getByRole("link", { name: "Next" }));
    await screen.findByText("Showing 20 of 24");
  });

  it("opening a return's order number links to its detail route", async () => {
    renderApp("/returns");
    await screen.findByRole("heading", { name: "Returns, disputes and claims" });
    const link = screen.getAllByRole("link", { name: /^Open return for order/ })[0]!;
    expect(link.getAttribute("href")).toMatch(/^\/returns\/ret-\d{4}$/);
  });

  it("says so when a filtered state has no matches on a page past the end", async () => {
    renderApp("/returns?filter=refunded&page=2");
    expect(await screen.findByText("No returns in this state right now.")).toBeTruthy();
  });
});
