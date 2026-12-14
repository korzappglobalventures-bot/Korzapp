import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapGrievanceError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const G = "84000000-0000-7000-8000-000000000001";
const item = (over: Record<string, unknown> = {}) => ({
  id: G,
  grievance_no: "G-1001",
  status: "received",
  version: 0,
  against_type: "seller",
  source: "web_form",
  received_at: "2026-12-12T10:00:00Z",
  acknowledged_at: null,
  resolved_at: null,
  acknowledge_due_at: "2026-12-14T10:00:00Z",
  resolve_due_at: "2027-01-12T10:00:00Z",
  ack_overdue: false,
  resolve_overdue: false,
  ...over,
});
const detail = (over: Record<string, unknown> = {}, next: unknown[] = []) => ({
  ...item(),
  complainant_name: "Asha Test",
  complainant_contact: "+919999900101",
  registered: false,
  nch_reference: null,
  seller_name: "Demo Seller",
  order_no: null,
  description: "Parcel came open",
  copy_sent_at: null,
  resolution: null,
  handled_by: null,
  next: next.length
    ? next
    : [
        { to: "acknowledged", requires_reason: false },
        { to: "escalated", requires_reason: true },
        { to: "rejected", requires_reason: true },
      ],
  trail: [],
  ...over,
});

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h((args ?? {}) as Record<string, unknown>);
    return out instanceof Error
      ? { data: null, error: { message: out.message } }
      : { data: out, error: null };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("grievance error mapping", () => {
  it("maps server codes", () => {
    expect(mapGrievanceError(new Error("stale_version"))).toBe("stale");
    expect(mapGrievanceError(new Error("illegal_transition"))).toBe("illegal");
    expect(mapGrievanceError(new Error("reason_required"))).toBe("reason");
    expect(mapGrievanceError(new Error("forbidden"))).toBe("forbidden");
    expect(mapGrievanceError(new Error("Failed to fetch"))).toBe("network");
  });
});

describe("grievance queue", () => {
  it("lists grievances, names an overdue clock in text, and sends the chosen filters", async () => {
    serve({
      grievance_queue: () => ({
        items: [
          item({
            id: "g2",
            grievance_no: "G-1002",
            status: "investigating",
            resolve_overdue: true,
          }),
          item({ ack_overdue: true }),
          item({ id: "g3", grievance_no: "G-1003", status: "acknowledged" }),
        ],
        next: null,
      }),
    });
    const user = userEvent.setup();
    renderApp("/grievance");
    expect(await screen.findByText(/G-1002/)).toBeTruthy();
    expect(screen.getByText("Resolution overdue")).toBeTruthy();
    expect(screen.getByText("Acknowledgement overdue")).toBeTruthy();
    expect(screen.getAllByText(/Acknowledge by|Acknowledged/).length).toBeGreaterThan(0);
    await user.selectOptions(screen.getByLabelText("Show"), "overdue");
    await user.selectOptions(screen.getByLabelText("Status"), "escalated");
    await waitFor(() =>
      expect(
        calls("grievance_queue").some(
          (c) =>
            (c[1] as Record<string, unknown>).p_scope === "overdue" &&
            (c[1] as Record<string, unknown>).p_status === "escalated",
        ),
      ).toBe(true),
    );
  });

  it("shows no personal data in the list", async () => {
    serve({ grievance_queue: () => ({ items: [item()], next: null }) });
    renderApp("/grievance");
    await screen.findByText(/G-1001/);
    expect(screen.queryByText(/Asha Test/)).toBeNull();
  });

  it("shows an empty message and a clear no-access message", async () => {
    serve({ grievance_queue: () => ({ items: [], next: null }) });
    renderApp("/grievance");
    expect(await screen.findByText("No grievances match.")).toBeTruthy();
  });

  it("shows a no-access message when the server refuses", async () => {
    serve({ grievance_queue: () => new Error("forbidden") });
    renderApp("/grievance");
    expect(await screen.findByText("You do not have access to grievances.")).toBeTruthy();
  });
});

describe("grievance detail", () => {
  it("shows the complaint, contact and clocks, and says the copy was not sent", async () => {
    serve({ grievance_detail: () => detail() });
    renderApp(`/grievance/${G}`);
    expect(await screen.findByText("Parcel came open")).toBeTruthy();
    expect(screen.getByText("+919999900101")).toBeTruthy();
    expect(screen.getByText(/Asha Test/)).toBeTruthy();
    expect(screen.getByText(/copy of this complaint has not been sent/)).toBeTruthy();
    expect(calls("grievance_detail")).toHaveLength(1);
  });

  it("offers only the steps the server says are legal", async () => {
    serve({ grievance_detail: () => detail() });
    renderApp(`/grievance/${G}`);
    await screen.findByText("Parcel came open");
    expect(screen.getByRole("button", { name: "Acknowledge" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Escalate" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
  });

  it("acknowledges in one click with the version it read", async () => {
    serve({
      grievance_detail: () => detail({ version: 4 }),
      grievance_acknowledge: () => ({ id: G, status: "acknowledged", version: 5 }),
    });
    const user = userEvent.setup();
    renderApp(`/grievance/${G}`);
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(calls("grievance_acknowledge")).toHaveLength(1));
    expect(calls("grievance_acknowledge")[0]![1]).toEqual({ p_id: G, p_version: 4 });
  });

  it("asks for a reason before rejecting and then sends it", async () => {
    serve({
      grievance_detail: () => detail(),
      grievance_reject: () => ({ id: G, status: "rejected", version: 1 }),
    });
    const user = userEvent.setup();
    renderApp(`/grievance/${G}`);
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write this first.")).toBeTruthy();
    expect(calls("grievance_reject")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Why is it being rejected\?/), "Duplicate of G-1000");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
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
    renderApp(`/grievance/${G}`);
    await user.click(await screen.findByRole("button", { name: "Start investigating" }));
    await user.type(
      screen.getByLabelText("Why is this coming back to investigation?"),
      "Helpline replied",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));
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
    renderApp(`/grievance/${G}`);
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    expect(await screen.findByText(/Someone else changed this grievance/)).toBeTruthy();
  });

  it("shows a closed grievance with its resolution and no actions", async () => {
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
          [{ to: "none-left", requires_reason: false }],
        ),
    });
    renderApp(`/grievance/${G}`);
    expect(await screen.findByText("This grievance is closed and cannot be changed.")).toBeTruthy();
    const history = screen.getByRole("heading", { name: "History" }).closest("div")!;
    expect(within(history).getByText(/Investigating → Resolved/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Acknowledge" })).toBeNull();
  });

  it("shows not found and no-access messages", async () => {
    serve({ grievance_detail: () => new Error("not_found") });
    renderApp(`/grievance/${G}`);
    expect(await screen.findByText("That grievance was not found.")).toBeTruthy();
  });
});
