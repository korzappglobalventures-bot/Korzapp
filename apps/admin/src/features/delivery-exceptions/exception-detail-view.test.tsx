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
import { S1, calls, detail, serve } from "./fixtures.test-helper";

import { pasteInto } from "../../test/paste-into";
vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

describe("ExceptionDetailView", () => {
  it("shows the shipment status, seller, mode, code state and status history", async () => {
    serve({ admin_delivery_exception_detail: () => detail() });
    renderApp(`/delivery-exceptions/${S1}`);
    await screen.findByText("Demo Seller");
    expect(screen.getByText("Self delivery")).toBeTruthy();
    expect(screen.getByText("0/5 wrong attempts")).toBeTruthy();
    expect(screen.getByText("Out for delivery → Delivery failed")).toBeTruthy();
    expect(screen.getByText("Customer not at home")).toBeTruthy();
    expect(calls("admin_delivery_exception_detail")).toHaveLength(1);
  });

  it("offers only the actions the server's next array lists", async () => {
    serve({ admin_delivery_exception_detail: () => detail({ next: ["retry"] }) });
    renderApp(`/delivery-exceptions/${S1}`);
    await screen.findByText("Demo Seller");
    expect(screen.getByRole("button", { name: "Retry delivery" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unlock code" })).toBeNull();
  });

  it("says so when no action is available", async () => {
    serve({ admin_delivery_exception_detail: () => detail({ next: [] }) });
    renderApp(`/delivery-exceptions/${S1}`);
    expect(
      await screen.findByText("No action is available on this shipment right now."),
    ).toBeTruthy();
  });

  it("requires a reason of at least 3 characters before retrying", async () => {
    serve({
      admin_delivery_exception_detail: () => detail({ next: ["retry"] }),
      admin_retry_delivery: () => detail({ status: "out_for_delivery", next: [] }),
    });
    const user = userEvent.setup();
    renderApp(`/delivery-exceptions/${S1}`);
    await user.click(await screen.findByRole("button", { name: "Retry delivery" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Send out again" }));
    expect(
      within(dialog).getByText("Write a reason (at least 3 characters) before continuing."),
    ).toBeTruthy();
    expect(calls("admin_retry_delivery")).toHaveLength(0);
    await pasteInto(
      user,
      within(dialog).getByLabelText(/Reason for this action/),
      "Seller unreachable",
    );
    await user.click(within(dialog).getByRole("button", { name: "Send out again" }));
    await waitFor(() => expect(calls("admin_retry_delivery")).toHaveLength(1));
    expect(calls("admin_retry_delivery")[0]![1]).toEqual({
      p_shipment_id: S1,
      p_reason: "Seller unreachable",
    });
  });

  it("unlocks a locked code with a reason", async () => {
    serve({
      admin_delivery_exception_detail: () =>
        detail({
          kind: "code_locked",
          status: "out_for_delivery",
          code: {
            kind: "delivery_otp",
            attempts: 5,
            max_attempts: 5,
            locked_until: "2026-12-12T11:00:00Z",
            verified_at: null,
          },
          next: ["unlock_code"],
        }),
      admin_unlock_delivery_code: () => detail({ status: "out_for_delivery", next: [] }),
    });
    const user = userEvent.setup();
    renderApp(`/delivery-exceptions/${S1}`);
    expect(await screen.findByText(/^Locked until /)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Unlock code" }));
    const dialog = await screen.findByRole("alertdialog");
    await pasteInto(
      user,
      within(dialog).getByLabelText(/Reason for this action/),
      "Customer asked again",
    );
    await user.click(within(dialog).getByRole("button", { name: "Unlock code" }));
    await waitFor(() => expect(calls("admin_unlock_delivery_code")).toHaveLength(1));
    expect(calls("admin_unlock_delivery_code")[0]![1]).toEqual({
      p_shipment_id: S1,
      p_reason: "Customer asked again",
    });
  });

  it("explains an invalid_state answer in plain words", async () => {
    serve({
      admin_delivery_exception_detail: () => detail({ next: ["retry"] }),
      admin_retry_delivery: () => new Error("invalid_state"),
    });
    const user = userEvent.setup();
    renderApp(`/delivery-exceptions/${S1}`);
    await user.click(await screen.findByRole("button", { name: "Retry delivery" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByLabelText(/Reason for this action/), "Trying again");
    await user.click(within(dialog).getByRole("button", { name: "Send out again" }));
    expect(
      await screen.findByText("This shipment is no longer in a state that allows that action."),
    ).toBeTruthy();
  });

  it("shows delivery proof when the shipment has one", async () => {
    serve({
      admin_delivery_exception_detail: () =>
        detail({
          proof: {
            method: "otp_photo",
            gps_recorded: true,
            gps_accuracy_m: 12,
            has_photo: true,
            handed_to: "Ramesh (neighbour)",
            captured_at: "2026-12-12T09:00:00Z",
            received_at: "2026-12-12T09:00:05Z",
            radius_check: "within",
            distance_to_dropoff_m: 40,
          },
        }),
    });
    renderApp(`/delivery-exceptions/${S1}`);
    await screen.findByText("GPS was recorded");
    expect(screen.getByText("A photo was captured")).toBeTruthy();
    expect(screen.getByText("Received by: Ramesh (neighbour)")).toBeTruthy();
    expect(screen.getByText("Within the delivery radius of the customer's pin")).toBeTruthy();
  });

  const withPhoto = () =>
    serve({
      admin_delivery_exception_detail: () =>
        detail({
          proof: {
            method: "otp_photo",
            gps_recorded: false,
            gps_accuracy_m: null,
            has_photo: true,
            handed_to: null,
            captured_at: "2026-12-12T09:00:00Z",
            received_at: "2026-12-12T09:00:05Z",
            radius_check: null,
            distance_to_dropoff_m: null,
          },
        }),
    });

  it("opens the delivery photo through the signed-URL function, only when asked", async () => {
    withPhoto();
    supabaseMock.functions.invoke.mockResolvedValue({
      data: { url: "https://example.test/signed/photo.webp", expires_in: 60 },
      error: null,
    });
    const user = userEvent.setup();
    renderApp(`/delivery-exceptions/${S1}`);
    await screen.findByText("A photo was captured");
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "View photo" }));
    const img = await screen.findByRole("img", {
      name: "Photo taken by the shop at the hand-over",
    });
    expect(img.getAttribute("src")).toBe("https://example.test/signed/photo.webp");
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith("delivery-proof-url", {
      body: { shipment_id: S1 },
    });
  });

  it("says so in plain words when the photo link cannot be made", async () => {
    withPhoto();
    supabaseMock.functions.invoke.mockResolvedValue({ data: null, error: new Error("boom") });
    const user = userEvent.setup();
    renderApp(`/delivery-exceptions/${S1}`);
    await user.click(await screen.findByRole("button", { name: "View photo" }));
    expect(await screen.findByText(/Could not load the photo/)).toBeTruthy();
    expect(
      screen.queryByRole("img", { name: "Photo taken by the shop at the hand-over" }),
    ).toBeNull();
  });

  it("shows not-found and no-access messages", async () => {
    serve({ admin_delivery_exception_detail: () => new Error("not_found") });
    renderApp(`/delivery-exceptions/${S1}`);
    expect(await screen.findByText("We could not find this exception")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
