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

const coupon = (over: Record<string, unknown>) => ({
  id: "c0160000-0000-7000-8000-000000000001",
  code: "WELCOME10",
  title: null,
  kind: "percent",
  value_bps: 1000,
  value_paise: null,
  max_discount_paise: 20000,
  min_order_paise: 0,
  budget_paise: 1000000,
  used_paise: 0,
  per_user_limit: 1,
  first_order_only: false,
  auto_apply: false,
  seller_share_bps: 0,
  funded_by: "platform",
  seller_id: null,
  category_ids: [],
  product_ids: [],
  valid_from: "2030-01-01T00:00:00Z",
  valid_to: "2030-02-01T00:00:00Z",
  status: "active",
  state: "scheduled",
  missing: [],
  needs_approval: false,
  created_by_me: false,
  requested_by_me: false,
  version: 3,
  redemptions: { held: 0, applied: 0, released: 0 },
  ...over,
});

let transitionError: { message: string; details?: string } | null = null;
beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  transitionError = null;
  supabaseMock.rpc.mockImplementation(async (name: string) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "coupon_list")
      return {
        data: {
          items: [
            coupon({}),
            coupon({
              id: "c0160000-0000-7000-8000-000000000002",
              code: "DRAFT20",
              status: "draft",
              state: "draft",
              budget_paise: null,
              missing: ["budget", "per_user_limit"],
            }),
            coupon({
              id: "c0160000-0000-7000-8000-000000000003",
              code: "WAIT30",
              status: "pending_approval",
              state: "pending_approval",
              requested_by_me: true,
            }),
          ],
          has_more: false,
          counts: { draft: 1, pending_approval: 1, active: 1, paused: 0, expired: 0 },
        },
        error: null,
      };
    if (name === "coupon_abuse_signals")
      return {
        data: {
          tries: {
            tries_hour: 12,
            refused_hour: 7,
            sources_hour: 3,
            at_limit_hour: 1,
            tries_day: 40,
            refused_day: 19,
            sources_day: 9,
          },
          coupons: [
            {
              coupon_id: "c0160000-0000-7000-8000-000000000001",
              code: "WELCOME10",
              title: null,
              status: "active",
              funded_by: "platform",
              redemptions_hour: 5,
              redemptions_day: 8,
              people_day: 6,
              budget_paise: 1000000,
              used_paise: 250000,
              used_pct: 25,
              burst: true,
            },
          ],
          limits: {
            per_minute: 20,
            failures_per_hour: 30,
            guest_per_minute: 20,
            retention_hours: 24,
          },
          burst_per_hour: 5,
          generated_at: "2030-01-01T00:00:00Z",
        },
        error: null,
      };
    if (name.startsWith("coupon_") && transitionError)
      return { data: null, error: transitionError };
    return { data: coupon({}), error: null };
  });
});

const TITLE = "Coupons";

describe("CouponsView", () => {
  it("shows each coupon with its state and what a draft still needs", async () => {
    renderApp("/coupons");
    await screen.findByRole("heading", { name: TITLE });
    const draft = await screen.findByRole("group", { name: "DRAFT20" });
    expect(within(draft).getByText(/budget, uses per customer/)).toBeTruthy();
    expect(within(draft).getByRole("button", { name: "Start" })).toBeTruthy();
    expect(
      within(await screen.findByRole("group", { name: "WELCOME10" })).getByText("Scheduled"),
    ).toBeTruthy();
  });

  it("shows abuse signals as counts only, and only after the person asks", async () => {
    const user = userEvent.setup();
    renderApp("/coupons");
    await screen.findByRole("group", { name: "WELCOME10" });
    expect(supabaseMock.rpc.mock.calls.some(([n]) => n === "coupon_abuse_signals")).toBe(false);
    await user.click(await screen.findByRole("button", { name: "Show abuse signals" }));
    expect(await screen.findByText("Refused tries, last hour")).toBeTruthy();
    expect(screen.getByText("Fast redemption")).toBeTruthy();
    expect(screen.getByText(/5 in the last hour · 8 in 24 hours · 6 people/)).toBeTruthy();
    expect(
      screen.getByText("A coupon is flagged when 5 or more redemptions happen within one hour."),
    ).toBeTruthy();
  });

  it("does not offer the requester a way to approve their own coupon", async () => {
    renderApp("/coupons");
    const wait = await screen.findByRole("group", { name: "WAIT30" });
    expect(within(wait).getByText("Waiting for a second person to approve.")).toBeTruthy();
    expect(within(wait).queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("will not pause without a reason, then sends the version it saw", async () => {
    const user = userEvent.setup();
    renderApp("/coupons");
    const row = await screen.findByRole("group", { name: "WELCOME10" });
    await user.click(await within(row).findByRole("button", { name: "Pause" }));
    const dialog = screen.getByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Pause coupon" }));
    expect(within(dialog).getByText("Write a reason before continuing.")).toBeTruthy();
    expect(supabaseMock.rpc.mock.calls.some(([n]) => n === "coupon_pause")).toBe(false);
    await user.type(within(dialog).getByRole("textbox"), "abuse suspected");
    await user.click(within(dialog).getByRole("button", { name: "Pause coupon" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("coupon_pause", {
        p_id: "c0160000-0000-7000-8000-000000000001",
        p_expected_version: 3,
        p_reason: "abuse suspected",
      }),
    );
  });

  it("says what is missing when the server refuses to start an incomplete coupon", async () => {
    const user = userEvent.setup();
    transitionError = { message: "not_complete", details: "budget,per_user_limit" };
    renderApp("/coupons");
    const row = await screen.findByRole("group", { name: "DRAFT20" });
    await user.click(within(row).getByRole("button", { name: "Start" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Start coupon" }),
    );
    expect(
      await within(screen.getByRole("alertdialog")).findByText(
        /Still needed: a budget, uses per customer/,
      ),
    ).toBeTruthy();
  });
});
