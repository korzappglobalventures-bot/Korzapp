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

describe("CustomerDetailView", () => {
  it("shows the masked profile summary and recent orders", async () => {
    renderApp("/customers/cus-0001");
    await screen.findByRole("heading", { name: "Ananya Krishnan" });
    expect(screen.getByText(/Phone: \+91 \*\*\*\*\*\*4821/)).toBeTruthy();
    expect(screen.getByText(/ORD-99410/)).toBeTruthy();
  });

  it("requires typing BLOCK to block an active account", async () => {
    const user = userEvent.setup();
    renderApp("/customers/cus-0001");
    await screen.findByRole("heading", { name: "Ananya Krishnan" });
    await user.click(screen.getByRole("button", { name: "Block / suspend account" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Type BLOCK exactly to continue.")).toBeTruthy();

    await user.type(screen.getByLabelText(/Type BLOCK to confirm/), "BLOCK");
    await user.type(screen.getByLabelText(/Reason for this action/), "Chargeback fraud confirmed.");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.getByText("Suspended")).toBeTruthy());
  });

  it("clears the fraud flag with a mandatory reason", async () => {
    const user = userEvent.setup();
    renderApp("/customers/cus-0002");
    await screen.findByRole("heading", { name: "Ritesh Oberoi" });
    await user.click(screen.getByRole("button", { name: "Clear fraud flag" }));
    await user.type(screen.getByLabelText(/Reason for this action/), "Manual review cleared him.");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByText("Flagged for fraud or return abuse")).toBeNull());
  });
});
