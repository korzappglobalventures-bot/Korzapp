import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { pasteInto } from "../../test/paste-into";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

let held: string[] = [];
function serve(handlers: Record<string, (args: Record<string, unknown>) => unknown>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (name === "holds_permission") return { data: held.includes(a.p_key as string), error: null };
    const h = handlers[name];
    return h
      ? { data: h(a), error: null }
      : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => c[1] as Record<string, unknown>);

const request = (over: Record<string, unknown> = {}) => ({
  id: 5,
  seller_id: "s1",
  seller_name: "Asha Looms",
  product_id: "p1",
  product_title: "Cotton saree",
  current_bps: 300,
  proposed_bps: 200,
  rate_now_bps: 300,
  reason: "Competitors charge less",
  status: "pending",
  created_at: "2026-12-01T00:00:00Z",
  decided_at: null,
  decision_reason: null,
  ...over,
});

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  held = ["fees.edit", "fees.approve"];
});

async function open(user: ReturnType<typeof userEvent.setup>) {
  renderApp("/fees");
  await user.click(await screen.findByRole("tab", { name: "Seller requests" }));
}

describe("Fees desk, Seller requests tab", () => {
  it("shows a pending request, warns when the rate has moved, and approves after a confirmation", async () => {
    const user = userEvent.setup();
    serve({
      fees_list_rates: () => ({ items: [], next: null }),
      fees_requests: () => ({
        items: [request(), request({ id: 6, product_title: "Silk scarf", rate_now_bps: 150 })],
      }),
      fees_decide_request: () => ({ id: 5, status: "approved" }),
    });
    await open(user);
    expect(await screen.findByText("Cotton saree")).toBeTruthy();
    expect(calls("fees_requests")[0]).toEqual({ p_status: "pending", p_limit: 50 });
    expect(screen.getAllByText("The shop saw 3% and asked for 2%")).toHaveLength(2);
    expect(screen.getByText("Rate in force now: 1.5%")).toBeTruthy();
    expect(screen.getAllByText(/The rate has already moved/)).toHaveLength(1);
    await user.click(screen.getAllByRole("button", { name: "Approve" })[0]!);
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Approve request" }));
    await waitFor(() => expect(calls("fees_decide_request")).toHaveLength(1));
    expect(calls("fees_decide_request")[0]).toEqual({
      p_request_id: 5,
      p_decision: "approve",
      p_reason: null,
    });
  });

  it("needs a reason to reject", async () => {
    const user = userEvent.setup();
    serve({
      fees_list_rates: () => ({ items: [], next: null }),
      fees_requests: () => ({ items: [request()] }),
      fees_decide_request: () => ({ id: 5, status: "rejected" }),
    });
    await open(user);
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Reject request" }));
    expect(await dialog.findByText("Write a reason of 3 to 500 characters.")).toBeTruthy();
    expect(dialog.getByLabelText(/^Reason/).getAttribute("aria-invalid")).toBe("true");
    expect(calls("fees_decide_request")).toHaveLength(0);
    await pasteInto(user, dialog.getByLabelText(/^Reason/), "Margin too thin");
    await user.click(dialog.getByRole("button", { name: "Reject request" }));
    await waitFor(() => expect(calls("fees_decide_request")).toHaveLength(1));
    expect(calls("fees_decide_request")[0]).toEqual({
      p_request_id: 5,
      p_decision: "reject",
      p_reason: "Margin too thin",
    });
  });

  it("hides Approve and Reject without fees.approve", async () => {
    const user = userEvent.setup();
    held = ["fees.edit"];
    serve({
      fees_list_rates: () => ({ items: [], next: null }),
      fees_requests: () => ({ items: [request()] }),
    });
    await open(user);
    expect(await screen.findByText("Cotton saree")).toBeTruthy();
    expect(await screen.findByText(/you do not have permission to decide it/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });
});
