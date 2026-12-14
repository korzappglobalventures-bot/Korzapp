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

describe("CatalogGovernanceView", () => {
  it("shows the Categories and attributes tab by default, with the category tree", async () => {
    renderApp("/catalog-governance");
    await screen.findByRole("heading", { name: "Catalog governance" });
    expect(
      screen.getByRole("tab", { name: "Categories and attributes" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getByRole("button", { name: /Groceries/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Packaged foods/ })).toBeTruthy();
    expect(
      screen.getByText("Pick a category from the tree to see and edit its attribute template."),
    ).toBeTruthy();
  });

  it("shows a category's attribute template when selected from the tree", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance");
    await screen.findByRole("heading", { name: "Catalog governance" });
    await user.click(screen.getByRole("button", { name: /Packaged foods/ }));
    expect(await screen.findByText("Net weight (g)")).toBeTruthy();
    expect(screen.getByText("FSSAI licence number")).toBeTruthy();
  });

  it("adds a new category and shows it in the tree", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance");
    await screen.findByRole("heading", { name: "Catalog governance" });
    await user.click(screen.getByRole("button", { name: "Add category" }));
    await user.type(screen.getByLabelText("Name"), "Toys and games");
    await user.type(screen.getByLabelText("Slug"), "toys-and-games");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("button", { name: /Toys and games/ })).toBeTruthy();
  });

  it("adds a new attribute template to the selected category", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance");
    await screen.findByRole("heading", { name: "Catalog governance" });
    await user.click(screen.getByRole("button", { name: /Packaged foods/ }));
    await screen.findByText("Net weight (g)");
    await user.click(screen.getByRole("button", { name: "Add attribute" }));
    await user.type(screen.getByLabelText("Code"), "shelf_life_days");
    await user.type(screen.getByLabelText("Label"), "Shelf life (days)");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Shelf life (days)")).toBeTruthy();
  });

  it("switches to the HSN and GST master tab and shows effective-dated rates", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance");
    await screen.findByRole("heading", { name: "Catalog governance" });
    await user.click(screen.getByRole("tab", { name: "HSN and GST master" }));
    await waitFor(() => expect(screen.getAllByText("Rice").length).toBeGreaterThan(0));
    expect(tableRowFor("Rice")).toBeTruthy();
    const pendingRow = tableRowFor("Apparel, knitted outerwear");
    expect(within(pendingRow).getByText("Awaiting second approval")).toBeTruthy();
  });

  it("adds and schedules a new HSN rate, which starts awaiting a second approval", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance");
    await screen.findByRole("heading", { name: "Catalog governance" });
    await user.click(screen.getByRole("tab", { name: "HSN and GST master" }));
    await user.click(screen.getByRole("button", { name: "Add / schedule HSN rate" }));

    await user.type(screen.getByLabelText("HSN code"), "9999");
    await user.type(screen.getByLabelText("Label"), "Test category item");
    await user.type(screen.getByLabelText(/GST rate \(basis points\)/), "1200");
    await user.type(screen.getByLabelText("Effective from"), "2027-01-01");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Add HSN rate 9999?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await user.type(screen.getByLabelText(/Reason for this action/), "New CA master update");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    const newRow = await waitFor(() => tableRowFor("9999"));
    expect(within(newRow).getByText("Awaiting second approval")).toBeTruthy();
  });

  it("switches to the Takedowns and keywords tab and shows the banned keyword list", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance");
    await screen.findByRole("heading", { name: "Catalog governance" });
    await user.click(screen.getByRole("tab", { name: "Takedowns and keywords" }));
    await waitFor(() => expect(screen.getAllByText(/GI tag/).length).toBeGreaterThan(0));
    expect(screen.getByText("Showing 5 of 8")).toBeTruthy();
  });

  it("adds a banned keyword and can remove it with a mandatory reason", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance");
    await screen.findByRole("heading", { name: "Catalog governance" });
    await user.click(screen.getByRole("tab", { name: "Takedowns and keywords" }));
    await user.click(screen.getByRole("button", { name: "Add banned keyword" }));
    await user.type(screen.getByLabelText("Term or claim"), "ayurvedic cure");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText(/ayurvedic cure/)).toBeTruthy();

    const removeButtons = screen.getAllByRole("button", { name: "Remove" });
    await user.click(removeButtons[removeButtons.length - 1]!);
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason for this action/), "No longer restricted");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByText(/ayurvedic cure/)).toBeNull());
  });

  it("filters the takedown queue by status and paginates", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance");
    await screen.findByRole("heading", { name: "Catalog governance" });
    await user.click(screen.getByRole("tab", { name: "Takedowns and keywords" }));
    await screen.findByText("Showing 5 of 8");
    await user.click(screen.getByRole("button", { name: "Dismissed" }));
    await waitFor(() => expect(screen.getByText("Showing 2 of 2")).toBeTruthy());
  });

  it("opens a takedown case detail sheet and takes a merge action", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance");
    await screen.findByRole("heading", { name: "Catalog governance" });
    await user.click(screen.getByRole("tab", { name: "Takedowns and keywords" }));
    await screen.findByText("Showing 5 of 8");

    await user.click(screen.getAllByRole("button", { name: "Hand-painted Clay Diya Set" })[0]!);
    expect(
      await screen.findByText(/Merge into: Hand-painted Clay Diya Set \(Set of 6\)/),
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Merge listings" }));
    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "Confirmed duplicate, merging stock",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getAllByText("Action taken").length).toBeGreaterThan(0));
  });
});
