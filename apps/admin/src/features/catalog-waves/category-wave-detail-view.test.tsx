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

describe("CategoryWaveDetailView", () => {
  it("shows the category's wave, status, licences, claims and checklist", async () => {
    renderApp("/catalog-waves/cw-groceries-packaged");
    await screen.findByRole("heading", { name: "Packaged foods" });
    expect(screen.getByText("Launch")).toBeTruthy();
    expect(screen.getAllByText("Active").length).toBeGreaterThan(0);
    expect(screen.getByText("Required licences: FSSAI")).toBeTruthy();
    expect(screen.getByText("Anand Kirana Store · FSSAI")).toBeTruthy();
  });

  it("shows a not-found message for an unknown category id", async () => {
    renderApp("/catalog-waves/does-not-exist");
    await screen.findByText("Category not found.");
  });

  it("gates an active category after a mandatory reason, and logs it in the history", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-waves/cw-groceries");
    await screen.findByRole("heading", { name: "Groceries" });

    await user.click(screen.getByRole("button", { name: "Gate category" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "Seller FSSAI renewals overdue",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getAllByText("Gated").length).toBeGreaterThan(0));
    expect(screen.getByRole("button", { name: "Enable category" })).toBeTruthy();
  });

  it("edits required licences and blocked claims after a mandatory reason", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-waves/cw-apparel");
    await screen.findByRole("heading", { name: "Apparel" });

    await user.click(
      screen.getByRole("button", { name: "Edit required licences and blocked claims" }),
    );
    await user.click(screen.getByRole("checkbox", { name: "GI tag" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "Apparel sellers reported fake GI claims",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("Blocked claims: GI tag")).toBeTruthy());
    expect(screen.getByText("Blocked claims updated")).toBeTruthy();
  });
});
