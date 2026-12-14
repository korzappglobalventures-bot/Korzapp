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
import { calls, G, queueItem, serve } from "./fixtures.test-helper";
import { mapGrievanceError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

/** Finds the desktop table `<tr>` containing the given text (the same text also appears in the mobile card). */
function tableRowFor(text: string): HTMLElement {
  const row = screen
    .getAllByText(text)
    .map((el) => el.closest("tr"))
    .find((tr): tr is HTMLTableRowElement => tr !== null);
  if (!row) throw new Error(`No table row found for text: ${text}`);
  return row;
}

describe("grievance error mapping", () => {
  it("maps server codes", () => {
    expect(mapGrievanceError(new Error("stale_version"))).toBe("stale");
    expect(mapGrievanceError(new Error("illegal_transition"))).toBe("illegal");
    expect(mapGrievanceError(new Error("reason_required"))).toBe("reason");
    expect(mapGrievanceError(new Error("forbidden"))).toBe("forbidden");
    expect(mapGrievanceError(new Error("Failed to fetch"))).toBe("network");
  });
});

describe("GrievancesView", () => {
  it("asks the server for every open status by default and lists what comes back", async () => {
    serve({
      grievance_queue: () => ({
        items: [
          queueItem(),
          queueItem({ id: "g2", grievance_no: "G-1002", status: "acknowledged" }),
        ],
        next: null,
      }),
    });
    renderApp("/grievances");
    await screen.findByRole("heading", { name: "Grievance workbench" });
    expect((await screen.findAllByText("G-1001")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("G-1002").length).toBeGreaterThan(0);
    expect((calls("grievance_queue")[0]![1] as Record<string, unknown>).p_status).toBeNull();
  });

  it("names an overdue clock in text, and shows no personal data in the list", async () => {
    serve({
      grievance_queue: () => ({
        items: [
          queueItem({ ack_overdue: true, acknowledge_due_at: "2020-01-01T00:00:00Z" }),
          queueItem({
            id: "g3",
            grievance_no: "G-1003",
            status: "investigating",
            resolve_overdue: true,
            resolve_due_at: "2020-01-01T00:00:00Z",
          }),
        ],
        next: null,
      }),
    });
    renderApp("/grievances");
    await screen.findAllByText("G-1001");
    expect(within(tableRowFor("G-1001")).getByText(/Acknowledge overdue by/)).toBeTruthy();
    expect(within(tableRowFor("G-1003")).getByText(/Resolve overdue by/)).toBeTruthy();
    expect(screen.queryByText(/Asha Test/)).toBeNull();
  });

  it.each([
    ["Acknowledge due", "received"],
    ["NCH escalated", "escalated"],
    ["Resolved", "resolved"],
    ["Closed", "rejected"],
  ])("the %s tab asks for status %s", async (tab, status) => {
    serve({ grievance_queue: () => ({ items: [], next: null }) });
    const user = userEvent.setup();
    renderApp("/grievances");
    await screen.findByRole("heading", { name: "Grievance workbench" });
    await user.click(screen.getByRole("tab", { name: tab }));
    await waitFor(() =>
      expect(
        calls("grievance_queue").some((c) => (c[1] as Record<string, unknown>).p_status === status),
      ).toBe(true),
    );
  });

  it("pages with the server cursor", async () => {
    const cursor = { resolve_due_at: "2027-01-12T10:00:00Z", id: G };
    serve({
      grievance_queue: (a) =>
        a.p_after
          ? { items: [queueItem({ id: "g9", grievance_no: "G-1009" })], next: null }
          : { items: [queueItem()], next: cursor },
    });
    const user = userEvent.setup();
    renderApp("/grievances");
    await screen.findAllByText("G-1001");
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect((await screen.findAllByText("G-1009")).length).toBeGreaterThan(0);
    expect(calls("grievance_queue").at(-1)![1]).toMatchObject({ p_after: cursor });
  });

  it("shows an empty message", async () => {
    serve({ grievance_queue: () => ({ items: [], next: null }) });
    renderApp("/grievances");
    expect(await screen.findByText("No grievances match this filter.")).toBeTruthy();
  });

  it("shows a no-access message when the server refuses", async () => {
    serve({ grievance_queue: () => new Error("forbidden") });
    renderApp("/grievances");
    expect(await screen.findByText("You do not have access to grievances.")).toBeTruthy();
  });

  it("opens the grievance detail from a row link", async () => {
    const { detail } = await import("./fixtures.test-helper");
    serve({
      grievance_queue: () => ({ items: [queueItem()], next: null }),
      grievance_detail: () => detail(),
    });
    const user = userEvent.setup();
    renderApp("/grievances");
    await user.click((await screen.findAllByRole("link", { name: "G-1001" }))[0]!);
    expect(await screen.findByText("Parcel came open")).toBeTruthy();
  });
});
