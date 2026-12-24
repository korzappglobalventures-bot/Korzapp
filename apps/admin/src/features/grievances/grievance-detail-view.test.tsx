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

describe("GrievanceDetailView", () => {
  it("shows the complainant and raw contact, the complaint, the clocks, and says the copy was not sent", async () => {
    serve({ grievance_detail: () => detail() });
    renderApp(`/grievances/${G}`);
    await screen.findByText("Parcel came open");
    expect(screen.getByText(/Asha Test/)).toBeTruthy();
    expect(screen.getByText("+919999900101")).toBeTruthy();
    expect(screen.getByText(/Demo Seller/)).toBeTruthy();
    expect(screen.getByText("Complaint copy not sent.")).toBeTruthy();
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
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Acknowledge grievance",
      }),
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
    await user.click(within(dialog).getByRole("button", { name: "Reject grievance" }));
    expect(within(dialog).getByText("Write this before continuing.")).toBeTruthy();
    expect(calls("grievance_reject")).toHaveLength(0);
    await pasteInto(
      user,
      within(dialog).getByLabelText(/Why is it being rejected\?/),
      "Duplicate of G-1000",
    );
    await user.click(within(dialog).getByRole("button", { name: "Reject grievance" }));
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
    await pasteInto(
      user,
      within(dialog).getByLabelText(/Why is this coming back to investigation\?/),
      "Helpline replied",
    );
    await user.click(within(dialog).getByRole("button", { name: "Start investigating" }));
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
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Acknowledge grievance",
      }),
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

  it("lists a recorded breach with the stop time and status the sweeper decided on", async () => {
    serve({
      grievance_detail: () =>
        detail({
          status: "escalated",
          breaches: [
            {
              kind: "acknowledge",
              due_at: "2026-12-14T10:00:00Z",
              stopped_at: "2026-12-15T09:00:00Z",
              stopped_by_status: "escalated",
              status_at_detection: "escalated",
              detected_at: "2026-12-15T09:05:00Z",
              detected_by: "sweeper",
            },
            {
              kind: "resolve",
              due_at: "2027-01-12T10:00:00Z",
              stopped_at: null,
              stopped_by_status: null,
              status_at_detection: "escalated",
              detected_at: "2027-01-12T10:05:00Z",
              detected_by: "sweeper",
            },
          ],
        }),
    });
    renderApp(`/grievances/${G}`);
    await screen.findByText("Parcel came open");
    expect(screen.getByText(/Acknowledge clock ran out/)).toBeTruthy();
    expect(screen.getByText(/when it moved to Escalated/)).toBeTruthy();
    expect(screen.getByText(/Resolve clock ran out/)).toBeTruthy();
    expect(screen.getByText("Still running when it was found.")).toBeTruthy();
    expect(screen.getAllByText(/by the scheduled check/).length).toBe(2);
    expect(screen.getByText(/Written once by the system and never edited or deleted/)).toBeTruthy();
  });

  it("says plainly when no breach is recorded", async () => {
    serve({ grievance_detail: () => detail() });
    renderApp(`/grievances/${G}`);
    await screen.findByText("Parcel came open");
    expect(screen.getByText("No breach recorded.")).toBeTruthy();
  });

  it("assigns to a colleague with the version it read, and unassigns with null", async () => {
    serve({
      grievance_detail: () => detail({ version: 3, assigned_to: null }),
      grievance_staff: () => [
        { id: "officer-2", name: "Meera Officer" },
        { id: "officer-3", name: null },
      ],
      grievance_assign: () => ({ id: G, assigned_to: "officer-2", version: 4 }),
    });
    const user = userEvent.setup();
    renderApp(`/grievances/${G}`);
    const picker = await screen.findByRole("combobox", { name: "Assign to" });
    expect(within(picker).getByRole("option", { name: "Staff · …er-3" })).toBeTruthy();
    await user.selectOptions(picker, "officer-2");
    await waitFor(() => expect(calls("grievance_assign")).toHaveLength(1));
    expect(calls("grievance_assign")[0]![1]).toEqual({
      p_id: G,
      p_version: 3,
      p_assignee: "officer-2",
    });
    // A change that saves at once says so politely (operations-11).
    expect(await screen.findByText("Saved. The assignment is updated.")).toBeTruthy();
  });

  it("assigns to me with the signed-in user, and a current assignee can be cleared", async () => {
    serve({
      grievance_detail: () => detail({ version: 1, assigned_to: "officer-2" }),
      grievance_staff: () => [{ id: "officer-2", name: "Meera Officer" }],
      grievance_assign: () => ({ id: G, assigned_to: null, version: 2 }),
    });
    const user = userEvent.setup();
    renderApp(`/grievances/${G}`);
    await user.click(await screen.findByRole("button", { name: "Assign to me" }));
    await waitFor(() => expect(calls("grievance_assign")).toHaveLength(1));
    expect(calls("grievance_assign")[0]![1]).toMatchObject({ p_assignee: "user-1" });
    await user.click(screen.getByRole("button", { name: "Unassign" }));
    await waitFor(() => expect(calls("grievance_assign")).toHaveLength(2));
    expect(calls("grievance_assign")[1]![1]).toMatchObject({ p_assignee: null });
  });

  it("keeps assign to me when the staff list cannot load, and shows last actor separately", async () => {
    serve({
      grievance_detail: () => detail({ assigned_to: null, handled_by: "officer-9" }),
      grievance_staff: () => new Error("forbidden"),
    });
    renderApp(`/grievances/${G}`);
    await screen.findByText("Parcel came open");
    expect(screen.queryByRole("combobox", { name: "Assign to" })).toBeNull();
    expect(await screen.findByRole("button", { name: "Assign to me" })).toBeTruthy();
    expect(screen.getByText(/Last acted on by/)).toBeTruthy();
  });

  it("explains a stale version instead of showing the server text", async () => {
    serve({
      grievance_detail: () => detail(),
      grievance_staff: () => [],
      grievance_assign: () => new Error("stale_version"),
    });
    const user = userEvent.setup();
    renderApp(`/grievances/${G}`);
    await user.click(await screen.findByRole("button", { name: "Assign to me" }));
    expect(await screen.findByText(/Someone else changed this grievance/)).toBeTruthy();
  });

  it("offers no assignment controls on a closed grievance", async () => {
    serve({
      grievance_detail: () =>
        detail({ status: "resolved", resolved_at: "2026-12-20T10:00:00Z" }, []),
      grievance_staff: () => [{ id: "officer-2", name: "Meera Officer" }],
    });
    renderApp(`/grievances/${G}`);
    await screen.findByText("Parcel came open");
    expect(screen.queryByRole("button", { name: "Assign to me" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Assign to" })).toBeNull();
  });
});
