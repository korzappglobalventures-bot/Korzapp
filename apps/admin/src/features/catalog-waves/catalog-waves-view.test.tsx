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

describe("CatalogWavesView", () => {
  it("shows the category wave matrix with all categories by default", async () => {
    renderApp("/catalog-waves");
    await screen.findByRole("heading", { name: "Category waves and gates" });
    expect(screen.getByText("Showing 5 of 10")).toBeTruthy();
    expect(screen.getAllByText("Groceries").length).toBeGreaterThan(0);
  });

  it("shows required licences and the compliance line on a row", async () => {
    renderApp("/catalog-waves");
    await screen.findByRole("heading", { name: "Category waves and gates" });
    const packagedRow = tableRowFor("Packaged foods");
    expect(within(packagedRow).getByText("FSSAI")).toBeTruthy();
  });

  it("filters to the Launch wave and shows blocked claims on a restricted category", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-waves");
    await screen.findByRole("heading", { name: "Category waves and gates" });
    await user.click(screen.getByRole("link", { name: "Launch" }));
    await waitFor(() => expect(screen.getByText("Showing 5 of 5")).toBeTruthy());
    expect(screen.queryAllByText("Cosmetics and personal care").length).toBe(0);

    const textilesRow = tableRowFor("Handloom textiles");
    expect(within(textilesRow).getByText("GI tag")).toBeTruthy();
    expect(within(textilesRow).getByText("Handloom")).toBeTruthy();
    expect(within(textilesRow).getByText("Handmade")).toBeTruthy();
  });

  it("filters to Wave 2 and shows a Gated status chip for a gated category", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-waves");
    await screen.findByRole("heading", { name: "Category waves and gates" });
    await user.click(screen.getByRole("link", { name: "Wave 2" }));
    await waitFor(() => expect(screen.getByText("Showing 2 of 2")).toBeTruthy());

    const cosmeticsRow = tableRowFor("Cosmetics and personal care");
    expect(within(cosmeticsRow).getByText("Gated")).toBeTruthy();
    expect(within(cosmeticsRow).getByText("1 / 4 sellers compliant")).toBeTruthy();
  });

  it("filters to All-India ready categories and paginates", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-waves");
    await screen.findByRole("heading", { name: "Category waves and gates" });
    await user.click(screen.getByRole("link", { name: "All-India" }));
    await waitFor(() => expect(screen.getByText("Showing 5 of 6")).toBeTruthy());
    expect(screen.queryAllByText("Groceries").length).toBe(0);

    await user.click(screen.getByRole("link", { name: "Next" }));
    await screen.findByText("Showing 6 of 6");
  });

  it("opens the category detail sheet from a row link", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-waves");
    await screen.findByRole("heading", { name: "Category waves and gates" });
    await user.click(screen.getAllByRole("link", { name: "Groceries" })[0]!);
    await screen.findByText("Preview data for this screen. Nothing here is saved yet.");
    expect(screen.getByRole("heading", { name: "Groceries" })).toBeTruthy();
  });
});
