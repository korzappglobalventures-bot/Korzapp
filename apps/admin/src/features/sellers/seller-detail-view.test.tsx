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

describe("SellerDetailView", () => {
  it("shows masked identifiers, the commission override and an empty history", async () => {
    renderApp("/sellers/seller-0002");
    await screen.findByRole("heading", { name: "Modern Electronics" });
    expect(screen.getByText("GSTIN: ending 4321")).toBeTruthy();
    expect(screen.getByText("PAN: ending 2345")).toBeTruthy();
    expect(screen.getByText("Udyam number: Not applicable")).toBeTruthy();
    expect(screen.getByText("Wireless Earbuds")).toBeTruthy();
    expect(screen.getByText("2.20% commission")).toBeTruthy();
    expect(screen.getByText("No warnings or holds yet.")).toBeTruthy();
  });

  it("says not found for an unknown seller id", async () => {
    renderApp("/sellers/seller-does-not-exist");
    expect(await screen.findByText("Seller not found.")).toBeTruthy();
  });

  it("issuing a warning requires a reason, then updates the status and history", async () => {
    const user = userEvent.setup();
    renderApp("/sellers/seller-0002");
    await screen.findByRole("heading", { name: "Modern Electronics" });

    await user.click(screen.getByRole("button", { name: "Issue warning" }));
    expect(screen.getByText("Issue a warning to this seller?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "Late dispatch on two orders this week",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("Warned")).toBeTruthy());
    expect(screen.getByText("Late dispatch on two orders this week")).toBeTruthy();
    expect(screen.getByText("Warning issued")).toBeTruthy();
  });

  it("verifying the maker badge replaces the action with the Verified Maker badge", async () => {
    const user = userEvent.setup();
    renderApp("/sellers/seller-0002");
    await screen.findByRole("heading", { name: "Modern Electronics" });
    expect(screen.getByText("Not verified yet.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Verify maker badge" }));
    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "Field visit confirmed the workshop",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Verify maker badge" })).toBeNull(),
    );
    expect(screen.getAllByText("Verified Maker").length).toBeGreaterThan(0);
  });

  it("suspending a seller removes the warning and hold actions", async () => {
    const user = userEvent.setup();
    renderApp("/sellers/seller-0002");
    await screen.findByRole("heading", { name: "Modern Electronics" });

    await user.click(screen.getByRole("button", { name: "Suspend seller" }));
    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "Duplicate PAN with seller-0006",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getAllByText("Suspended").length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: "Issue warning" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Put on hold" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Suspend seller" })).toBeNull();
  });
});
