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

type Reply = { data: unknown; error: unknown };
let held: string[] = [];
function serve(handlers: Record<string, (args: Record<string, unknown>) => Reply>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (name === "holds_permission") return { data: held.includes(a.p_key as string), error: null };
    const h = handlers[name];
    return h ? h(a) : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => c[1] as Record<string, unknown>);
const ok = (data: unknown) => () => ({ data, error: null });

const rate = (over: Record<string, unknown> = {}) => ({
  id: 1,
  scope: "platform",
  scope_id: "platform",
  scope_label: null,
  category_id: null,
  band_min_paise: null,
  band_max_paise: null,
  rate_bps: 150,
  valid_from: "2026-01-01T00:00:00Z",
  valid_to: null,
  status: "active",
  reason: "Launch rate",
  made_by: "system",
  approved_by_you: false,
  ...over,
});
const proposal = (over: Record<string, unknown> = {}) => ({
  id: 7,
  scope: "category",
  scope_id: "c1",
  scope_label: "Textiles",
  category_id: "c1",
  band_min_paise: null,
  band_max_paise: null,
  proposed_bps: 250,
  current_bps: 150,
  valid_from: null,
  reason: "Cover costs",
  increase: true,
  rising_listings: 3,
  affected_listings: 9,
  status: "pending",
  created_at: "2026-12-01T00:00:00Z",
  decided_at: null,
  decision_reason: null,
  mine: false,
  ...over,
});

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  held = ["fees.edit", "fees.approve"];
});

describe("Fees desk, Rates tab", () => {
  it("lists rates as percentages with their status, shows no roadmap note, and proposes a platform rate after a preview", async () => {
    const user = userEvent.setup();
    serve({
      fees_list_rates: ok({
        items: [
          rate(),
          rate({
            id: 2,
            scope: "category_band",
            scope_label: "Textiles",
            band_min_paise: 50000,
            band_max_paise: null,
            rate_bps: 5,
            made_by: "you",
          }),
        ],
        next: null,
      }),
      fees_categories: ok({ items: [] }),
      fees_preview_change: ok({
        affected: 4,
        rising: 0,
        falling: 1,
        unknown: 0,
        max_rise_bps: 0,
        capped: false,
        increase: false,
        notice_days: null,
      }),
      fees_propose: ok({ id: 9, status: "pending" }),
    });
    renderApp("/fees");
    expect((await screen.findAllByText("Platform default")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("1.5%")).length).toBeGreaterThan(0);
    expect(screen.getByText("0.05%")).toBeTruthy();
    expect(screen.getByText(/Textiles · ₹500 and above/)).toBeTruthy();
    expect(screen.queryByText("Not built yet")).toBeNull();
    expect(screen.getAllByText("Active").length).toBeGreaterThan(0);
    expect(calls("fees_list_rates")[0]).toMatchObject({ p_status: "current", p_scope: null });

    await user.click(await screen.findByRole("button", { name: "New rate" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText(/^Commission rate/), "50.01");
    await user.click(dialog.getByRole("button", { name: "Check the effect" }));
    expect(await dialog.findByText(/Enter a rate from 0 to 50/)).toBeTruthy();
    await user.clear(dialog.getByLabelText(/^Commission rate/));
    await user.type(dialog.getByLabelText(/^Commission rate/), "1.5");
    await user.click(dialog.getByRole("button", { name: "Check the effect" }));
    expect(await dialog.findByText("Live listings affected: 4.")).toBeTruthy();
    expect(calls("fees_preview_change")[0]).toEqual({
      p_scope: "platform",
      p_product_id: null,
      p_category_id: null,
      p_band_min: null,
      p_band_max: null,
      p_bps: 150,
      p_valid_from: null,
    });
    await pasteInto(user, dialog.getByLabelText(/^Reason for this change/), "Align with plan");
    await user.click(dialog.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(calls("fees_propose")).toHaveLength(1));
    expect(calls("fees_propose")[0]).toMatchObject({ p_bps: 150, p_reason: "Align with plan" });
  });
});

describe("Fees desk, Approvals tab", () => {
  it("lets another person approve after a confirmation, and hides decisions on my own request", async () => {
    const user = userEvent.setup();
    serve({
      fees_list_rates: ok({ items: [], next: null }),
      fees_proposals: ok({
        items: [proposal(), proposal({ id: 8, mine: true, scope_label: "Toys" })],
      }),
      fees_decide: ok({ id: 7, status: "approved" }),
    });
    renderApp("/fees");
    await user.click(await screen.findByRole("tab", { name: "Approvals" }));
    expect((await screen.findAllByText("1.5% to 2.5%")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Increase: 3 of 9 live listings would pay more.").length).toBe(2);
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeTruthy();
    expect(screen.getByText(/You made this request/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Approve change" }));
    await waitFor(() => expect(calls("fees_decide")).toHaveLength(1));
    expect(calls("fees_decide")[0]).toEqual({
      p_proposal_id: 7,
      p_decision: "approve",
      p_reason: null,
    });
  });
});

describe("Fees desk, Calculator tab", () => {
  it("quotes a category price and always says what is not included", async () => {
    const user = userEvent.setup();
    serve({
      fees_list_rates: ok({ items: [], next: null }),
      fees_categories: ok({
        items: [{ id: "c1", name: "Textiles", parent_id: null, path: "Textiles" }],
      }),
      commission_quote: ok({
        rate_bps: 150,
        rate_scope: "platform",
        qty: 2,
        base_paise: 100000,
        commission_paise: 1500,
        take_home_paise: 98500,
        upcoming: { rate_bps: 200, from: "2027-03-01T00:00:00Z" },
        not_included: ["gst", "tcs", "tds", "delivery"],
      }),
    });
    renderApp("/fees");
    await user.click(await screen.findByRole("tab", { name: "Calculator" }));
    expect(
      screen.getByText(/GST, TCS, TDS and delivery are not included in this figure/),
    ).toBeTruthy();
    await user.selectOptions(screen.getByLabelText(/^Calculate for/), "category");
    await user.selectOptions(await screen.findByLabelText(/^Category/), "c1");
    await user.type(screen.getByLabelText(/^Selling price/), "500");
    await user.clear(screen.getByLabelText(/^Quantity/));
    await user.type(screen.getByLabelText(/^Quantity/), "2");
    await user.click(screen.getByRole("button", { name: "Calculate" }));
    expect(await screen.findByText("₹15")).toBeTruthy();
    expect(screen.getByText("₹985")).toBeTruthy();
    expect(screen.getByText(/the rate changes to 2%/)).toBeTruthy();
    expect(calls("commission_quote")[0]).toEqual({
      p_product_id: null,
      p_category_id: "c1",
      p_price_paise: 50000,
      p_qty: 2,
    });
  });
});
