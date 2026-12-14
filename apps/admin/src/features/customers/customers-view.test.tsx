import { screen, waitFor } from "@testing-library/react";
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

describe("CustomersView", () => {
  it("lists customers with masked phone and account status", async () => {
    renderApp("/customers");
    await screen.findByRole("heading", { name: "Customers" });
    expect(screen.getAllByText("Ananya Krishnan").length).toBeGreaterThan(0);
    expect(screen.getAllByText("+91 ******4821").length).toBeGreaterThan(0);
  });

  it("flags accounts tied to fraud or return abuse", async () => {
    renderApp("/customers");
    await screen.findByRole("heading", { name: "Customers" });
    expect(screen.getAllByText("Flagged for fraud or return abuse").length).toBeGreaterThan(0);
  });

  it("searches by name and narrows the list", async () => {
    const user = userEvent.setup();
    renderApp("/customers");
    await screen.findByRole("heading", { name: "Customers" });
    await user.type(screen.getByLabelText(/Search by name, phone or city/), "Ananya");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(screen.getByText("Showing 1 of 1")).toBeTruthy());
  });

  it("opens the customer detail sheet from a row link", async () => {
    const user = userEvent.setup();
    renderApp("/customers");
    await screen.findByRole("heading", { name: "Customers" });
    await user.click(screen.getAllByRole("link", { name: "Ananya Krishnan" })[0]!);
    await screen.findByText("Preview data for this screen. Nothing here is saved yet.");
    expect(screen.getByRole("heading", { name: "Ananya Krishnan" })).toBeTruthy();
  });
});
