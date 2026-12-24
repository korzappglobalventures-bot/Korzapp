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
    expect(mapGrievanceError(new Error("grievance_closed"))).toBe("closed");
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
    await screen.findByRole("heading", { name: "Grievances", level: 1 });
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
    await screen.findByRole("heading", { name: "Grievances", level: 1 });
    await user.click(screen.getByRole("button", { name: tab }));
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

  it("shows an empty message, and a filtered one with Clear filters", async () => {
    serve({ grievance_queue: () => ({ items: [], next: null }) });
    const { router } = renderApp("/grievances");
    expect(await screen.findByText("No open grievances.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Clear filters" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Mine" }));
    expect(await screen.findByText("No grievances match this filter.")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("link", { name: "Clear filters" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it("shows a no-access message when the server refuses", async () => {
    serve({ grievance_queue: () => new Error("forbidden") });
    renderApp("/grievances");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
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

  it.each([
    ["Mine", "mine"],
    ["Unassigned", "unassigned"],
    ["Breach recorded", "breached"],
  ])("the %s filter asks the server for scope %s", async (pill, scope) => {
    serve({ grievance_queue: () => ({ items: [], next: null, breached_count: 0 }) });
    const user = userEvent.setup();
    renderApp("/grievances");
    await screen.findByRole("heading", { name: "Grievances", level: 1 });
    await user.click(screen.getByRole("button", { name: pill }));
    await waitFor(() =>
      expect(
        calls("grievance_queue").some((c) => (c[1] as Record<string, unknown>).p_scope === scope),
      ).toBe(true),
    );
  });

  it("keeps the status tab when the scope changes", async () => {
    serve({ grievance_queue: () => ({ items: [], next: null, breached_count: 0 }) });
    const user = userEvent.setup();
    renderApp("/grievances");
    await screen.findByRole("heading", { name: "Grievances", level: 1 });
    await user.click(screen.getByRole("button", { name: "NCH escalated" }));
    await user.click(screen.getByRole("button", { name: "Mine" }));
    await waitFor(() =>
      expect(calls("grievance_queue").at(-1)![1]).toMatchObject({
        p_status: "escalated",
        p_scope: "mine",
      }),
    );
  });

  it("marks a recorded breach in text and says nobody is notified outside the list", async () => {
    serve({
      grievance_queue: () => ({
        items: [
          queueItem({ ack_breached: true }),
          queueItem({
            id: "g4",
            grievance_no: "G-1004",
            status: "investigating",
            resolve_breached: true,
          }),
        ],
        next: null,
        breached_count: 2,
      }),
    });
    renderApp("/grievances");
    await screen.findAllByText("G-1001");
    expect(within(tableRowFor("G-1001")).getByText("Acknowledge breach recorded")).toBeTruthy();
    expect(within(tableRowFor("G-1004")).getByText("Resolve breach recorded")).toBeTruthy();
    expect(screen.getByText(/2 open grievances have a recorded SLA breach/)).toBeTruthy();
    expect(screen.getByText(/Nobody is notified outside this list/)).toBeTruthy();
  });

  it("shows no breach banner when none is recorded", async () => {
    serve({ grievance_queue: () => ({ items: [queueItem()], next: null, breached_count: 0 }) });
    renderApp("/grievances");
    await screen.findAllByText("G-1001");
    expect(screen.queryByText(/recorded SLA breach/)).toBeNull();
  });

  it("names who has each grievance: nobody, you, or a colleague from the picker list", async () => {
    serve({
      grievance_queue: () => ({
        items: [
          queueItem(),
          queueItem({ id: "g5", grievance_no: "G-1005", assigned_to: "user-1" }),
          queueItem({ id: "g6", grievance_no: "G-1006", assigned_to: "officer-2" }),
        ],
        next: null,
      }),
      grievance_staff: () => [{ id: "officer-2", name: "Meera Officer" }],
    });
    renderApp("/grievances");
    await screen.findAllByText("G-1001");
    expect(within(tableRowFor("G-1001")).getByText("Not assigned")).toBeTruthy();
    await waitFor(() => expect(within(tableRowFor("G-1005")).getByText("You")).toBeTruthy());
    await waitFor(() =>
      expect(within(tableRowFor("G-1006")).getByText("Meera Officer")).toBeTruthy(),
    );
  });
});
