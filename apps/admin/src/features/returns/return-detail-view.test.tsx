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

import { pasteInto } from "../../test/paste-into";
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

// Fixed preview fixtures from mock.ts's buildOne(), picked for one property each:
const AWAITING_PICKUP_ID = "ret-0001"; // return_requested, before pickup
const QC_PENDING_ID = "ret-0004"; // return_picked_up, QC not recorded yet
const QC_PASSED_ID = "ret-0005"; // qc_passed, no claim, refund approvable
const CLAIM_OPEN_ID = "ret-0006"; // qc_failed_claim, claim open
const REFUNDED_DISPUTED_ID = "ret-0007"; // refunded, disputed

describe("ReturnDetailView", () => {
  it("renders the return summary, reason, pickup proof, QC and claim sections", async () => {
    renderApp(`/returns/${QC_PENDING_ID}`);
    await screen.findByText(/ORD-/);
    expect(screen.getByText("Customer reason")).toBeTruthy();
    expect(screen.getByText("Pickup proof")).toBeTruthy();
    expect(screen.getByText("QC outcome")).toBeTruthy();
    expect(screen.getByText("Claim")).toBeTruthy();
    expect(
      screen.getByText("Preview data for this screen. Nothing here is saved yet."),
    ).toBeTruthy();
  });

  it("closing the sheet navigates back to the returns list", async () => {
    const { router } = renderApp(`/returns/${AWAITING_PICKUP_ID}`);
    await screen.findByText("Actions");
    await userEvent.setup().click(screen.getByRole("button", { name: "Back to returns" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
  });

  it("offers Cancel return only before pickup", async () => {
    renderApp(`/returns/${AWAITING_PICKUP_ID}`);
    await screen.findByText("Actions");
    expect(screen.getByRole("button", { name: "Cancel return" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record QC" })).toBeNull();
  });

  it("cancelling a return requires a reason, then cancels it and records it in history", async () => {
    const user = userEvent.setup();
    renderApp(`/returns/${AWAITING_PICKUP_ID}`);
    await user.click(await screen.findByRole("button", { name: "Cancel return" }));
    expect(screen.getByText("Cancel this return request?")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this action/),
      "Customer withdrew request",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.queryByText("Cancel this return request?")).toBeNull());
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByText((text) => text.includes("Return cancelled"))).toBeTruthy();
    expect(screen.getByText((text) => text.includes("Customer withdrew request"))).toBeTruthy();
  });

  it("recording QC as fail opens a claim and moves the return to QC failed", async () => {
    const user = userEvent.setup();
    renderApp(`/returns/${QC_PENDING_ID}`);
    await user.click(await screen.findByRole("button", { name: "Record QC" }));
    await user.selectOptions(screen.getByLabelText("Outcome"), "fail");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Record QC outcome as Fail?")).toBeTruthy();
    await pasteInto(user, screen.getByLabelText(/Reason for this action/), "Item arrived broken");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("QC failed — claim")).toBeTruthy());
    expect(screen.getByText((text) => text.includes("QC recorded as Fail"))).toBeTruthy();
  });

  it("approving a refund for a QC-passed return moves it to refunded", async () => {
    const user = userEvent.setup();
    renderApp(`/returns/${QC_PASSED_ID}`);
    await user.click(await screen.findByRole("button", { name: "Approve refund" }));
    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this action/),
      "QC passed, item resellable",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getAllByText("Refunded").length).toBeGreaterThan(0));
    expect(screen.getByText((text) => text.includes("Refund approved"))).toBeTruthy();
  });

  it("allocating an open claim's cost to the platform records it in history", async () => {
    const user = userEvent.setup();
    renderApp(`/returns/${CLAIM_OPEN_ID}`);
    await user.click(await screen.findByRole("button", { name: "Allocate cost" }));
    await user.selectOptions(screen.getByLabelText("Allocate to"), "platform");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Allocate this claim's cost to Platform?")).toBeTruthy();
    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this action/),
      "Partner at fault, not seller",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(screen.getByText((text) => text.includes("Cost allocated to Platform"))).toBeTruthy(),
    );
  });

  it("escalating to a dispute marks the return disputed", async () => {
    const user = userEvent.setup();
    renderApp(`/returns/${QC_PENDING_ID}`);
    await user.click(await screen.findByRole("button", { name: "Escalate to dispute" }));
    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this action/),
      "Customer disputes the QC call",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("Disputed")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Escalate to dispute" })).toBeNull();
  });

  it("does not offer Escalate to dispute for a return already marked disputed", async () => {
    renderApp(`/returns/${REFUNDED_DISPUTED_ID}`);
    await screen.findByText("Actions");
    expect(screen.getByText("Disputed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Escalate to dispute" })).toBeNull();
  });
});
