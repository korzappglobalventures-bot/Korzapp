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

// Fixed preview fixtures from mock.ts's buildOne(), picked for one property each:
const OPEN_ID = "exc-0004"; // open, HYPERLOCAL (no OTP for this mode)
const RESOLVED_ID = "exc-0001"; // already resolved
const OTP_LOCKED_ID = "exc-0007"; // open, PICKUP, otp_attempts 3 -> locked
const OTP_UNLOCKED_ID = "exc-0013"; // open, SELF, otp_attempts 2 -> not locked

describe("ExceptionDetailView", () => {
  it("renders the exception summary, seller, SLA, OTP, GPS and photo sections", async () => {
    renderApp(`/delivery-exceptions/${OPEN_ID}`);
    await screen.findByText(/KZ-/);
    expect(screen.getByText("Delivery OTP")).toBeTruthy();
    expect(screen.getByText("GPS evidence")).toBeTruthy();
    expect(screen.getByText("Photo proof")).toBeTruthy();
    expect(screen.getByText("Delivery attempts")).toBeTruthy();
    expect(
      screen.getByText("Preview data for this screen. Nothing here is saved yet."),
    ).toBeTruthy();
  });

  it("shows no OTP section content for a mode that does not use OTP", async () => {
    renderApp(`/delivery-exceptions/${OPEN_ID}`);
    await screen.findByText(/KZ-/);
    expect(screen.getByText("No OTP is required for this delivery mode.")).toBeTruthy();
  });

  it("closing the sheet navigates back to the delivery exceptions list", async () => {
    const { router } = renderApp(`/delivery-exceptions/${OPEN_ID}`);
    await screen.findByText("Actions");
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Back to delivery exceptions" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/delivery-exceptions"));
  });

  it("hides resolve/escalate/reassign for an already-resolved exception", async () => {
    renderApp(`/delivery-exceptions/${RESOLVED_ID}`);
    await screen.findByText("Actions");
    expect(screen.queryByRole("button", { name: "Mark resolved" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Escalate to seller" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reassign delivery" })).toBeNull();
  });

  it("mark resolved requires a reason, then resolves the exception and records it in history", async () => {
    const user = userEvent.setup();
    renderApp(`/delivery-exceptions/${OPEN_ID}`);
    await user.click(await screen.findByRole("button", { name: "Mark resolved" }));
    expect(screen.getByText("Mark this exception resolved?")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await user.type(screen.getByLabelText(/Reason for this action/), "Customer confirmed receipt");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.queryByText("Mark this exception resolved?")).toBeNull());
    expect(screen.getByText("Resolved")).toBeTruthy();
    expect(screen.getByText((text) => text.includes("Exception marked resolved"))).toBeTruthy();
    expect(screen.getByText((text) => text.includes("Customer confirmed receipt"))).toBeTruthy();
  });

  it("escalating to the seller records the action in history", async () => {
    const user = userEvent.setup();
    renderApp(`/delivery-exceptions/${OPEN_ID}`);
    await user.click(await screen.findByRole("button", { name: "Escalate to seller" }));
    await user.type(screen.getByLabelText(/Reason for this action/), "Needs seller input");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("Escalated")).toBeTruthy());
    expect(screen.getByText((text) => text.includes("Escalated to the seller"))).toBeTruthy();
  });

  it("reassigning delivery picks a new mode, then confirms with a reason before applying it", async () => {
    const user = userEvent.setup();
    renderApp(`/delivery-exceptions/${OPEN_ID}`);
    await user.click(await screen.findByRole("button", { name: "Reassign delivery" }));

    await user.selectOptions(screen.getByLabelText("New delivery mode"), "COURIER");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Reassign delivery to Courier?")).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason for this action/), "Hyperlocal partner declined");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(
        screen.getByText((text) => text.includes("Delivery reassigned to Courier")),
      ).toBeTruthy(),
    );
  });

  it("offers Unlock OTP attempts only when the fixture is locked, and clears it on confirm", async () => {
    const user = userEvent.setup();
    renderApp(`/delivery-exceptions/${OTP_LOCKED_ID}`);
    await screen.findByText("Actions");
    expect(screen.getByText("Locked after too many wrong attempts")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Unlock OTP attempts" }));
    await user.type(screen.getByLabelText(/Reason for this action/), "Customer verified by call");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(screen.queryByText("Locked after too many wrong attempts")).toBeNull(),
    );
    expect(screen.getByText((text) => text.includes("OTP attempts unlocked"))).toBeTruthy();
  });

  it("does not offer Unlock OTP attempts for an OTP-eligible fixture that is not locked", async () => {
    renderApp(`/delivery-exceptions/${OTP_UNLOCKED_ID}`);
    await screen.findByText("Actions");
    expect(screen.getByText("2 attempts used")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unlock OTP attempts" })).toBeNull();
  });
});
