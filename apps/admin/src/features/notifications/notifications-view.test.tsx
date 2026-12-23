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

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const overview = (over: Record<string, unknown> = {}) => ({
  window: "24h",
  queue: { queued: 3, sending: 1, overdue: 2, oldest_wait_seconds: 420 },
  gates: {
    send_enabled: false,
    kill_switch_on: false,
    marketing_off: false,
    providers: { sms: null, whatsapp: null, email: null },
  },
  jobs: { sent: 5, dead: 1, suppressed: 7 },
  dead: { count: 1 },
  suppressed_by_reason: [
    { reason: "channel_off", count: 6 },
    { reason: "something_new", count: 1 },
  ],
  by_template: [{ template: "order_placed", channel: "sms", sent: 5, failed: 1, suppressed: 0 }],
  ...over,
});

const job = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  created_at: "2026-12-16T05:00:00Z",
  template: "order_placed",
  channel: "sms",
  status: "dead",
  attempts: 5,
  failure_code: "provider_down",
  reason: null,
  fallback: false,
  recipient: "user ...1234",
  ...over,
});

let OVERVIEW: unknown;
let JOBS: (status: string) => unknown;
let FORBIDDEN = false;

function serve() {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (FORBIDDEN && name.startsWith("admin_notify"))
      return { data: null, error: { message: "forbidden" } };
    if (name === "admin_notify_overview") return { data: OVERVIEW, error: null };
    if (name === "admin_notify_jobs")
      return { data: JOBS((args as { p_status: string }).p_status), error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (n: string) =>
  supabaseMock.rpc.mock.calls.filter((c) => c[0] === n).map((c) => c[1] as Record<string, unknown>);

beforeEach(() => {
  OVERVIEW = overview();
  JOBS = (status) => ({ items: status === "dead" ? [job(2), job(1)] : [], next: null });
  FORBIDDEN = false;
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["audit.view"]);
});

describe("Notifications desk", () => {
  it("says plainly that sending is off and shows the queue and counts", async () => {
    serve();
    renderApp("/notifications");
    expect(await screen.findByText(/Sending is OFF/)).toBeTruthy();
    expect(screen.getByText("Overdue (more than 5 minutes)")).toBeTruthy();
    expect(screen.getByText("7 minutes")).toBeTruthy();
    expect(screen.getByText("Sending is off for that channel")).toBeTruthy();
    expect(screen.getByText("Other reason")).toBeTruthy();
    // Message names read as words, never the template code.
    expect(screen.getByRole("rowheader", { name: "Order placed" })).toBeTruthy();
    expect(screen.queryByText("order_placed")).toBeNull();
  });

  it("lists dead jobs with a masked recipient and no message text, and switches status", async () => {
    const user = userEvent.setup();
    serve();
    renderApp("/notifications");
    expect(await screen.findAllByText(/user \.\.\.1234/)).toHaveLength(2);
    expect(screen.getByRole("main").textContent).not.toMatch(/\+91|\d{10}/);
    await user.click(screen.getByRole("button", { name: "Sent" }));
    expect(await screen.findByText("No jobs with this status.")).toBeTruthy();
    expect(calls("admin_notify_jobs").map((c) => c.p_status)).toEqual(["dead", "sent"]);
  });

  it("changes the period", async () => {
    const user = userEvent.setup();
    serve();
    renderApp("/notifications");
    await screen.findByText(/Sending is OFF/);
    await user.click(screen.getByRole("button", { name: "Last 7 days" }));
    await waitFor(() => expect(calls("admin_notify_overview").at(-1)).toEqual({ p_window: "7d" }));
  });

  it("shows the access message, without a retry button, when the server says forbidden", async () => {
    FORBIDDEN = true;
    serve();
    renderApp("/notifications");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(within(document.body).queryByText(/Sending is OFF/)).toBeNull();
  });
});
