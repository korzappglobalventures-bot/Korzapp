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

describe("ComplianceView", () => {
  it("shows the dark-pattern audit result and the 13-pattern checklist by default", async () => {
    renderApp("/compliance");
    await screen.findByRole("heading", { name: "Compliance centre" });
    expect(screen.getByText("Pass, with actions")).toBeTruthy();
    expect(screen.getByText("Nagging")).toBeTruthy();
    expect(screen.getByText("Rank manipulation")).toBeTruthy();
  });

  it("logs a new audit after filling the form and a mandatory reason", async () => {
    const user = userEvent.setup();
    renderApp("/compliance");
    await screen.findByRole("heading", { name: "Compliance centre" });

    await user.click(screen.getByRole("button", { name: "Log new audit" }));
    await user.type(screen.getByLabelText(/Auditor name/), "Internal Compliance Team");
    await user.type(screen.getByLabelText(/Scope/), "Checkout and listings, Q1 sweep");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "Scheduled quarterly internal sweep",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(
        screen.getByText(
          /2026 audit by Internal Compliance Team|audit by Internal Compliance Team/,
        ),
      ).toBeTruthy(),
    );
  });

  it("switches to Policy versions and DPDP and shows the policy table and erasure queue", async () => {
    const user = userEvent.setup();
    renderApp("/compliance");
    await screen.findByRole("heading", { name: "Compliance centre" });
    await user.click(screen.getByRole("tab", { name: "Policy versions and DPDP" }));

    expect(screen.getAllByText("Terms").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Pending").length).toBeGreaterThan(0);
  });

  it("approves an erasure request after a typed confirmation and a mandatory reason", async () => {
    const user = userEvent.setup();
    renderApp("/compliance");
    await screen.findByRole("heading", { name: "Compliance centre" });
    await user.click(screen.getByRole("tab", { name: "Policy versions and DPDP" }));

    await user.click(screen.getAllByRole("button", { name: "Approve erasure" })[0]!);
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Type ERASE exactly to continue.")).toBeTruthy();

    await user.type(screen.getByLabelText(/Type ERASE to confirm/), "ERASE");
    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "Cooling-off period has passed; no blockers remain",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getAllByText("Completed").length).toBeGreaterThan(0));
  });

  it("switches to the Prior-price and ranking log and opens a detail sheet", async () => {
    const user = userEvent.setup();
    renderApp("/compliance");
    await screen.findByRole("heading", { name: "Compliance centre" });
    await user.click(screen.getByRole("tab", { name: "Prior-price and ranking log" }));

    await user.click(screen.getAllByRole("button", { name: "View detail" })[0]!);
    await screen.findByText(/Lowest price in the last 30 days/);
  });
});
