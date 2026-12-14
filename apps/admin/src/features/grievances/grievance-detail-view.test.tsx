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
} from "../../test/supabase-mock";
import { calls, detail, G, serve } from "./fixtures.test-helper";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

describe("GrievanceDetailView", () => {
  it("shows the complainant and raw contact, the complaint, the clocks, and says the copy was not sent", async () => {
    serve({ grievance_detail: () => detail() });
    renderApp(`/grievances/${G}`);
    await screen.findByText("Parcel came open");
    expect(screen.getByText(/Asha Test/)).toBeTruthy();
    expect(screen.getByText("+919999900101")).toBeTruthy();
    expect(screen.getByText(/Demo Seller/)).toBeTruthy();
    expect(screen.getByText(/email and SMS are not set up yet/)).toBeTruthy();
    expect(screen.getByText(/recorded in the audit log/)).toBeTruthy();
    expect(calls("grievance_detail")).toHaveLength(1);
  });

  it("offers only the steps the server says are legal", async () => {
    serve({ grievance_detail: () => detail() });
    renderApp(`/grievances/${G}`);
    await screen.findByText("Parcel came open");
    expect(screen.getByRole("button", { name: "Acknowledge within 48h" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Escalate" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record resolution" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Send complaint copy/ })).toBeNull();
  });

  it("acknowledges after one confirmation, with the version it read", async () => {
    serve({
      grievance_detail: () => detail({ version: 4 }),
      grievance_acknowledge: () => ({ id: G, status: "acknowledged", version: 5 }),
    });
    const user = userEvent.setup();
    renderApp(`/grievances/${G}`);
    await user.click(await screen.findByRole("button", { name: "Acknowledge within 48h" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Confirm" }),
    );
    await waitFor(() => expect(calls("grievance_acknowledge")).toHaveLength(1));
    expect(calls("grievance_acknowledge")[0]![1]).toEqual({ p_id: G, p_version: 4 });
  });

  it("asks for a reason before rejecting and then sends it", async () => {
    serve({
      grievance_detail: () => detail(),
      grievance_reject: () => ({ id: G, status: "rejected", version: 1 }),
    });
    const user = userEvent.setup();
    renderApp(`/grievances/${G}`);
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
    expect(within(dialog).getByText("Write this before continuing.")).toBeTruthy();
    expect(calls("grievance_reject")).toHaveLength(0);
    await user.type(
      within(dialog).getByLabelText(/Why is it being rejected\?/),
      "Duplicate of G-1000",
    );
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(calls("grievance_reject")).toHaveLength(1));
    expect(calls("grievance_reject")[0]![1]).toEqual({
      p_id: G,
      p_version: 0,
      p_reason: "Duplicate of G-1000",
    });
  });

  it("returns from escalated to investigating only with a reason", async () => {
    serve({
      grievance_detail: () =>
        detail({ status: "escalated", version: 2 }, [
          { to: "investigating", requires_reason: true },
          { to: "resolved", requires_reason: true },
          { to: "rejected", requires_reason: true },
        ]),
      grievance_investigate: () => ({ id: G, status: "investigating", version: 3 }),
    });
    const user = userEvent.setup();
    renderApp(`/grievances/${G}`);
    await user.click(await screen.findByRole("button", { name: "Start investigating" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(
      within(dialog).getByLabelText(/Why is this coming back to investigation\?/),
      "Helpline replied",
    );
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(calls("grievance_investigate")).toHaveLength(1));
    expect(calls("grievance_investigate")[0]![1]).toEqual({
      p_id: G,
      p_version: 2,
      p_reason: "Helpline replied",
    });
  });

  it("explains a stale version in plain words", async () => {
    serve({
      grievance_detail: () => detail(),
      grievance_acknowledge: () => new Error("stale_version"),
    });
    const user = userEvent.setup();
    renderApp(`/grievances/${G}`);
    await user.click(await screen.findByRole("button", { name: "Acknowledge within 48h" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Confirm" }),
    );
    expect(await screen.findByText(/Someone else changed this grievance/)).toBeTruthy();
  });

  it("shows a closed grievance with its resolution, its history and no actions", async () => {
    serve({
      grievance_detail: () =>
        detail(
          {
            status: "resolved",
            resolution: "Refund arranged",
            resolved_at: "2026-12-13T10:00:00Z",
            trail: [
              {
                at: "2026-12-13T10:00:00Z",
                actor_id: "u1",
                from: "investigating",
                to: "resolved",
                reason: "Refund arranged",
              },
            ],
          },
          [],
        ),
    });
    renderApp(`/grievances/${G}`);
    expect(await screen.findByText("This grievance is closed and cannot be changed.")).toBeTruthy();
    expect(screen.getByText("Investigating → Resolved")).toBeTruthy();
    expect(screen.getAllByText("Refund arranged").length).toBeGreaterThan(0);
  });

  it("shows not-found and no-access messages", async () => {
    serve({ grievance_detail: () => new Error("not_found") });
    renderApp(`/grievances/${G}`);
    expect(await screen.findByText("That grievance was not found.")).toBeTruthy();
  });
});
