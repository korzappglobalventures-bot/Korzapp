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

const plan = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  name: "Gold",
  price_paise: 50000,
  billing_period: "monthly",
  active: true,
  created_by: "u1",
  created_at: "2026-12-20T00:00:00Z",
  updated_at: "2026-12-20T00:00:00Z",
  version: 1,
  ...over,
});

const item = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  seller_id: "sel1",
  seller_name: "Namkeen Corner",
  plan_id: "p1",
  plan_name: "Gold",
  status: "pending_payment",
  amount_paise: 50000,
  billing_period: "monthly",
  reference: null,
  recorded_at: null,
  approved_at: null,
  period_start: null,
  period_end: null,
  decision_reason: null,
  created_at: "2026-12-30T00:00:00Z",
  version: 1,
  ...over,
});

let PLANS: unknown[];
let QUEUE: { items: unknown[]; has_more: boolean; can_record: boolean; can_decide: boolean };

function serve() {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_subscription_plans") return { data: PLANS, error: null };
    if (name === "admin_subscription_queue") return { data: QUEUE, error: null };
    if (name === "admin_save_subscription_plan") {
      const a = args as { p_name: string; p_price_paise: number; p_billing_period: string };
      return {
        data: plan({
          name: a.p_name,
          price_paise: a.p_price_paise,
          billing_period: a.p_billing_period,
        }),
        error: null,
      };
    }
    if (name === "admin_subscription_record_payment") {
      return {
        data: {
          ...item(),
          status: "awaiting_approval",
          reference: (args as { p_reference: string }).p_reference,
        },
        error: null,
      };
    }
    if (name === "admin_subscription_decide") {
      const a = args as { p_decision: string };
      return {
        data: { ...item(), status: a.p_decision === "approve" ? "active" : "rejected" },
        error: null,
      };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  PLANS = [plan()];
  QUEUE = { items: [item()], has_more: false, can_record: true, can_decide: true };
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["settlement.prepare", "settlement.approve"]);
});

describe("Seller subscriptions desk", () => {
  it("lists the queue with a Record payment action for a pending row", async () => {
    serve();
    renderApp("/subscriptions");
    expect(await screen.findByText("Namkeen Corner")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Record payment" })).toBeTruthy();
  });

  it("records a payment and shows it waiting for approval", async () => {
    const user = userEvent.setup();
    serve();
    renderApp("/subscriptions");
    await user.click(await screen.findByRole("button", { name: "Record payment" }));
    const dialog = within(screen.getByRole("alertdialog"));
    await user.type(dialog.getByLabelText(/Payment reference/), "UPI123456");
    await user.type(dialog.getByLabelText(/Reason/), "Received by UPI, screenshot on file");
    QUEUE = {
      items: [item({ status: "awaiting_approval", reference: "UPI123456" })],
      has_more: false,
      can_record: true,
      can_decide: true,
    };
    await user.click(dialog.getByRole("button", { name: "Record payment" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull(),
    );
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  it("approves a subscription awaiting approval", async () => {
    const user = userEvent.setup();
    QUEUE = {
      items: [item({ status: "awaiting_approval", reference: "UPI123456" })],
      has_more: false,
      can_record: true,
      can_decide: true,
    };
    serve();
    renderApp("/subscriptions");
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Approve" }),
    );
    await waitFor(() =>
      expect(supabaseMock.rpc.mock.calls.some((c) => c[0] === "admin_subscription_decide")).toBe(
        true,
      ),
    );
  });

  it("lists plans and can create one", async () => {
    const user = userEvent.setup();
    serve();
    renderApp("/subscriptions");
    await user.click(await screen.findByRole("tab", { name: "Plans" }));
    expect(await screen.findByText(/Gold/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add a plan" }));
    await user.type(screen.getByLabelText(/Plan name/), "Platinum");
    await user.type(screen.getByLabelText(/Price/), "1000");
    await user.click(screen.getByRole("button", { name: "Add a plan" }));
    await waitFor(() =>
      expect(supabaseMock.rpc.mock.calls.some((c) => c[0] === "admin_save_subscription_plan")).toBe(
        true,
      ),
    );
  });
});
