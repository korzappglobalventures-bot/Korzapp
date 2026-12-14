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

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  supabaseMock.rpc.mockImplementation(async (name) =>
    name === "holds_permission" ? { data: true, error: null } : { data: null, error: null },
  );
});

/** Finds the desktop table `<tr>` containing the given text (the same text also appears in the
 * mobile card). */
function tableRowFor(text: string): HTMLElement {
  const row = screen
    .getAllByText(text)
    .map((el) => el.closest("tr"))
    .find((tr): tr is HTMLTableRowElement => tr !== null);
  if (!row) throw new Error(`No table row found for text: ${text}`);
  return row;
}

describe("SellersView", () => {
  it("shows the Sellers directory tab by default, listing sellers with status and segment", async () => {
    renderApp("/sellers");
    await screen.findByRole("heading", { name: "Sellers" });
    expect(
      screen.getByRole("tab", { name: "Sellers directory" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getAllByText("Anand Kirana Store").length).toBeGreaterThan(0);
    expect(screen.getByText("Showing 5 of 12")).toBeTruthy();
  });

  it("flags a Segment C seller past ~80% of the GST threshold, and shows the Verified Maker badge", async () => {
    renderApp("/sellers");
    await screen.findByRole("heading", { name: "Sellers" });
    const row = tableRowFor("Anand Kirana Store");
    expect(within(row).getByText("82% of GST threshold")).toBeTruthy();

    const makerRow = tableRowFor("Shree Fabrics");
    expect(within(makerRow).getByText("Verified Maker")).toBeTruthy();
  });

  it("filters by status via the filter pills", async () => {
    const user = userEvent.setup();
    const { router } = renderApp("/sellers");
    await screen.findByRole("heading", { name: "Sellers" });
    await user.click(screen.getByRole("link", { name: "Suspended" }));
    expect(router.state.location.search).toEqual({ tab: "directory", status: "suspended" });
    expect(screen.getAllByText("Desert Rose Cosmetics").length).toBeGreaterThan(0);
    expect(screen.queryAllByText("Anand Kirana Store").length).toBe(0);
  });

  it("filters by tax segment via the filter pills", async () => {
    const user = userEvent.setup();
    renderApp("/sellers");
    await screen.findByRole("heading", { name: "Sellers" });
    await user.click(screen.getByRole("link", { name: "Segment B" }));
    expect(screen.getAllByText("Shree Fabrics").length).toBeGreaterThan(0);
    expect(screen.queryAllByText("Anand Kirana Store").length).toBe(0);
  });

  it("searches sellers by name", async () => {
    const user = userEvent.setup();
    renderApp("/sellers");
    await screen.findByRole("heading", { name: "Sellers" });
    await user.type(screen.getByLabelText("Search sellers"), "Pottery");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() =>
      expect(screen.getAllByText("Jaipur Blue Pottery Studio").length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByText("Anand Kirana Store").length).toBe(0);
  });

  it("paginates the directory with Previous/Next", async () => {
    const user = userEvent.setup();
    renderApp("/sellers");
    await screen.findByRole("heading", { name: "Sellers" });
    expect(screen.getByText("Showing 5 of 12")).toBeTruthy();
    await user.click(screen.getByRole("link", { name: "Next" }));
    await screen.findByText("Showing 10 of 12");
  });

  it("switches to the Seller Success console and shows the onboarding funnel and visit log", async () => {
    const user = userEvent.setup();
    renderApp("/sellers");
    await screen.findByRole("heading", { name: "Sellers" });
    await user.click(screen.getByRole("tab", { name: "Seller Success console" }));
    expect(await screen.findByText("Onboarding funnel")).toBeTruthy();
    expect(screen.getByText("Lead")).toBeTruthy();
    expect(screen.getByText("Live (5+ products)")).toBeTruthy();
    expect(screen.getAllByText("Meena Joshi").length).toBeGreaterThan(0);
  });

  it("opens the seller detail sheet from a directory row", async () => {
    const user = userEvent.setup();
    renderApp("/sellers");
    await screen.findByRole("heading", { name: "Sellers" });
    await user.click(screen.getAllByRole("link", { name: "Anand Kirana Store" })[0]!);
    await screen.findByText("Mock data for now; no backend wiring yet.");
    expect(screen.getByText("PAN: ending 1234")).toBeTruthy();
  });
});
