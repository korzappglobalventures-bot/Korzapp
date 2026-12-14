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

describe("GrievancesView", () => {
  it("shows the Open tab by default with the three open statuses", async () => {
    renderApp("/grievances");
    await screen.findByRole("heading", { name: "Grievance workbench" });
    expect(screen.getByText("Showing 5 of 5")).toBeTruthy();
    expect(screen.getAllByText("G-2026-000101").length).toBeGreaterThan(0);
  });

  it("filters to Acknowledge due and shows an overdue chip", async () => {
    const user = userEvent.setup();
    renderApp("/grievances");
    await screen.findByRole("heading", { name: "Grievance workbench" });
    await user.click(screen.getByRole("tab", { name: "Acknowledge due" }));
    await waitFor(() => expect(screen.getByText("Showing 3 of 3")).toBeTruthy());

    const row = tableRowFor("G-2026-000104");
    expect(within(row).getByText(/Acknowledge overdue by/)).toBeTruthy();
  });

  it("filters to NCH escalated and shows the Escalated status chip", async () => {
    const user = userEvent.setup();
    renderApp("/grievances");
    await screen.findByRole("heading", { name: "Grievance workbench" });
    await user.click(screen.getByRole("tab", { name: "NCH escalated" }));
    await waitFor(() => expect(screen.getByText("Showing 2 of 2")).toBeTruthy());

    const row = tableRowFor("G-2026-000102");
    expect(within(row).getByText("Escalated")).toBeTruthy();
  });

  it("filters to Resolved and Closed tabs", async () => {
    const user = userEvent.setup();
    renderApp("/grievances");
    await screen.findByRole("heading", { name: "Grievance workbench" });

    await user.click(screen.getByRole("tab", { name: "Resolved" }));
    await waitFor(() => expect(screen.getByText("Showing 1 of 1")).toBeTruthy());
    expect(screen.getAllByText("G-2026-000105").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("tab", { name: "Closed" }));
    await waitFor(() => expect(screen.getByText("Showing 1 of 1")).toBeTruthy());
    expect(screen.getAllByText("G-2026-000106").length).toBeGreaterThan(0);
  });

  it("opens the grievance detail sheet from a row link", async () => {
    const user = userEvent.setup();
    renderApp("/grievances");
    await screen.findByRole("heading", { name: "Grievance workbench" });
    await user.click(screen.getAllByRole("link", { name: "G-2026-000101" })[0]!);
    await screen.findByText("Preview data for this screen. Nothing here is saved yet.");
    expect(screen.getByRole("heading", { name: "G-2026-000101" })).toBeTruthy();
  });
});
