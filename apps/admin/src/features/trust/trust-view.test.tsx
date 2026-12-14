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

function tableRowFor(text: string): HTMLElement {
  const row = screen
    .getAllByText(text)
    .map((el) => el.closest("tr"))
    .find((tr): tr is HTMLTableRowElement => tr !== null);
  if (!row) throw new Error(`No table row found for text: ${text}`);
  return row;
}

describe("TrustView", () => {
  it("shows all cases by default", async () => {
    renderApp("/trust");
    await screen.findByRole("heading", { name: "Trust and safety" });
    expect(screen.getByText("Showing 5 of 8")).toBeTruthy();
    expect(screen.getAllByText("TC-2026-0301").length).toBeGreaterThan(0);
  });

  it("filters to COD abuse and shows a risk chip", async () => {
    const user = userEvent.setup();
    renderApp("/trust");
    await screen.findByRole("heading", { name: "Trust and safety" });
    await user.click(screen.getByRole("tab", { name: "COD abuse" }));
    await waitFor(() => expect(screen.getByText("Showing 2 of 2")).toBeTruthy());

    const row = tableRowFor("TC-2026-0301");
    expect(within(row).getByText("High risk")).toBeTruthy();
  });

  it("filters to Linked seller accounts", async () => {
    const user = userEvent.setup();
    renderApp("/trust");
    await screen.findByRole("heading", { name: "Trust and safety" });
    await user.click(screen.getByRole("tab", { name: "Linked seller accounts" }));
    await waitFor(() => expect(screen.getByText("Showing 2 of 2")).toBeTruthy());
    expect(screen.getAllByText("Desert Rose Cosmetics").length).toBeGreaterThan(0);
  });

  it("opens the case detail sheet from a row link", async () => {
    const user = userEvent.setup();
    renderApp("/trust");
    await screen.findByRole("heading", { name: "Trust and safety" });
    await user.click(screen.getAllByRole("link", { name: "TC-2026-0301" })[0]!);
    await screen.findByText("Preview data for this screen. Nothing here is saved yet.");
    expect(screen.getByRole("heading", { name: "TC-2026-0301" })).toBeTruthy();
  });
});
