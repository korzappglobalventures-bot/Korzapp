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

const KEYS = [
  { key: "wishlist.max_items", kind: "number", value_type: "int", allowed: null, is_prefix: false },
  {
    key: "returns.refund_trigger",
    kind: "text",
    value_type: "text",
    allowed: ["pickup", "qc"],
    is_prefix: false,
  },
];
const proposal = (over: Record<string, unknown> = {}) => ({
  id: 7,
  key: "wishlist.max_items",
  action: "set",
  value: 10,
  value_type: "int",
  reason: "Cap the wishlist for the pilot",
  status: "pending",
  proposed_by_name: "Maker One",
  proposed_at: "2026-12-24T10:00:00Z",
  decided_by_name: null,
  decided_at: null,
  decision_reason: null,
  mine: false,
  can_decide: true,
  can_withdraw: false,
  current_value: null,
  stale: false,
  ...over,
});
const ROW = {
  id: 3,
  key: "returns.refund_trigger",
  scope: "global",
  value: "qc",
  value_type: "text",
  status: "in_force",
  valid_from: "2026-12-16T09:58:09Z",
  valid_to: null,
  reason: "dev",
  created_at: "2026-12-16T09:58:09Z",
  created_by_name: "Staff",
  approved_by_name: "Staff Two",
  known: true,
};

let decideError: string | null = null;
let pending = [proposal()];
function setRpc() {
  decideError = null;
  pending = [proposal()];
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_config_keys") return { data: KEYS, error: null };
    if (name === "admin_config_proposals") return { data: { items: pending }, error: null };
    if (name === "admin_config_list") return { data: { items: [ROW], next: null }, error: null };
    if (name === "admin_config_decide")
      return decideError
        ? { data: null, error: { message: decideError } }
        : { data: { status: "approved" }, error: null };
    if (name === "admin_config_propose") return { data: { id: 8, status: "pending" }, error: null };
    return { data: null, error: null };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  setRpc();
});

const TITLE = "Platform settings";

describe("ConfigView", () => {
  it("lists waiting proposals and values, and shows an unset value as not set", async () => {
    renderApp("/config");
    await screen.findByRole("heading", { name: TITLE });
    expect(await screen.findByText(/Proposed by Maker One/)).toBeTruthy();
    expect(screen.getAllByText("not set").length).toBeGreaterThan(0);
    expect((await screen.findAllByText("In force")).length).toBeGreaterThan(0);
  });

  it("lets a different person approve and calls the server with the proposal id", async () => {
    const user = userEvent.setup();
    renderApp("/config");
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Approve" }),
    );
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("admin_config_decide", {
        p_id: 7,
        p_approve: true,
        p_reason: null,
      }),
    );
  });

  it("will not reject without a reason", async () => {
    const user = userEvent.setup();
    renderApp("/config");
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Reject" }),
    );
    expect(
      within(screen.getByRole("alertdialog")).getByText("Write at least 10 characters."),
    ).toBeTruthy();
    expect(supabaseMock.rpc.mock.calls.some(([n]) => n === "admin_config_decide")).toBe(false);
  });

  it("shows the maker-checker refusal in plain words", async () => {
    decideError = "maker_checker";
    const user = userEvent.setup();
    renderApp("/config");
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Approve" }),
    );
    expect(await screen.findByText("A different person must decide your proposal.")).toBeTruthy();
  });

  it("hides the approve buttons for the maker's own proposal and offers withdraw", async () => {
    pending = [proposal({ mine: true, can_decide: false, can_withdraw: true })];
    renderApp("/config");
    expect(await screen.findByRole("button", { name: "Withdraw" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("refuses an unknown key and a bad value before asking the server", async () => {
    const user = userEvent.setup();
    renderApp("/config");
    await screen.findByRole("heading", { name: "Propose a change" });
    await user.type(await screen.findByLabelText(/Setting key/), "env.name");
    expect(await screen.findByText("This key cannot be changed on this screen.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send for approval" }));
    expect(supabaseMock.rpc.mock.calls.some(([n]) => n === "admin_config_propose")).toBe(false);
  });
});
