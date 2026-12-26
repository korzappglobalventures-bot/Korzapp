import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { commissionParamsOf } from "../notifications/link";
import type { SellerNotification } from "../notifications/schema";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e790000-0000-7000-8000-000000000001";
const PID = "d5790000-0000-7000-8000-000000000001";

const product = (status = "published") => ({
  product_id: PID,
  seller_id: SELLER,
  title: "Blue Pot",
  description: null,
  category: { id: "cat-1", name: "Pottery" },
  hsn_code: "6912",
  origin_country: "IN",
  attributes: {},
  images: [],
  customisation_fields: [],
  is_maker_made: true,
  status,
  version: 1,
  review_reason: null,
  listing_status: "live",
  skus: [
    {
      sku_id: "a5790000-0000-7000-8000-000000000001",
      seller_sku: "POT-1",
      variant: {},
      stock_type: "ready",
      lead_time_days: null,
      handling_flags: [],
      weight_g: null,
      dims_mm: null,
      mrp_paise: 100000,
      active: true,
      version: 1,
      selling_paise: 100000,
      stock: null,
    },
  ],
  can_edit: false,
  can_submit: false,
  missing: [],
});
// 100000 paise at 2% = 2000 commission, 98000 take-home.
const quote = {
  rate_bps: 200,
  rate_scope: "platform",
  qty: 1,
  base_paise: 100000,
  commission_paise: 2000,
  take_home_paise: 98000,
  upcoming: null,
  not_included: [],
};
const req = (over: Record<string, unknown> = {}) => ({
  id: 7,
  product_id: PID,
  product_title: "Blue Pot",
  current_bps: 200,
  proposed_bps: 150,
  reason: "Slow season",
  status: "pending",
  created_at: "2026-12-10T10:00:00Z",
  decided_at: null,
  decision_reason: null,
  ...over,
});

type Over = {
  items?: () => unknown[];
  agent?: boolean;
  submit?: () => unknown;
  withdraw?: () => unknown;
  status?: string;
  notifications?: unknown[];
};
function serve(o: Over = {}) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    const out = (v: unknown) =>
      v instanceof Error ? { data: null, error: { message: v.message } } : { data: v, error: null };
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: o.agent === true }, error: null };
    if (name === "seller_get_product") return { data: product(o.status), error: null };
    if (name === "list_categories") return { data: { categories: [] }, error: null };
    if (name === "list_category_attributes") return { data: { attributes: [] }, error: null };
    if (name === "commission_quote") return { data: quote, error: null };
    if (name === "seller_rate_requests") return out({ items: o.items ? o.items() : [] });
    if (name === "seller_request_rate_change")
      return out(o.submit?.() ?? { id: 8, status: "pending", current_bps: 200, proposed_bps: 150 });
    if (name === "seller_withdraw_rate_request")
      return out(o.withdraw?.() ?? { id: 7, status: "withdrawn" });
    if (name === "my_notifications")
      return {
        data: { items: o.notifications ?? [], next: null, unread_count: 0 },
        error: null,
      };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("ask for a lower rate on a listing", () => {
  it("sends the right bps and reason and shows the live estimate", async () => {
    serve();
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.type(await screen.findByLabelText(/Rate you ask for/), "1.5");
    // 100000 at 1.5% = 1500 commission, 98500 take-home; today 98000.
    expect(
      await screen.findByText(/At 1\.5% you would receive about .*985.* instead of .*980/),
    ).toBeTruthy();
    await user.type(screen.getByLabelText(/Why are you asking/), "Slow season");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(calls("seller_request_rate_change")).toHaveLength(1));
    expect(calls("seller_request_rate_change")[0]![1]).toEqual({
      p_product_id: PID,
      p_bps: 150,
      p_reason: "Slow season",
    });
  });

  it("refuses a rate that is not lower, and a non-percent, without calling the server", async () => {
    serve();
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    const rate = await screen.findByLabelText(/Rate you ask for/);
    await user.type(screen.getByLabelText(/Why are you asking/), "Slow season");
    const send = screen.getByRole("button", { name: "Send request" }) as HTMLButtonElement;
    await user.type(rate, "2");
    expect(await screen.findByText(/Ask for a rate lower than your current 2%/)).toBeTruthy();
    expect(send.disabled).toBe(true);
    await user.clear(rate);
    await user.type(rate, "abc");
    expect(await screen.findByText(/Type a percent like 1\.5/)).toBeTruthy();
    expect(send.disabled).toBe(true);
    expect(calls("seller_request_rate_change")).toHaveLength(0);
  });

  it("shows plain words for a server refusal and never the raw code", async () => {
    serve({ submit: () => new Error("rate_outside_guardrail") });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.type(await screen.findByLabelText(/Rate you ask for/), "0.1");
    await user.type(screen.getByLabelText(/Why are you asking/), "Please");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(
      await screen.findByText("That rate cannot be accepted. Please try a different rate."),
    ).toBeTruthy();
    expect(screen.queryByText(/rate_outside_guardrail/)).toBeNull();
  });

  it("shows the open request with Withdraw instead of the form", async () => {
    serve({ items: () => [req()] });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Your request is waiting for a decision")).toBeTruthy();
    expect(screen.queryByLabelText(/Rate you ask for/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Withdraw request" }));
    await waitFor(() => expect(calls("seller_withdraw_rate_request")).toHaveLength(1));
    expect(calls("seller_withdraw_rate_request")[0]![1]).toEqual({ p_request_id: 7 });
  });

  it("is also offered on a paused listing", async () => {
    serve({ status: "paused" });
    renderApp(`/products/${PID}`);
    expect(await screen.findByLabelText(/Rate you ask for/)).toBeTruthy();
  });

  it("shows nothing to a delivery-agent-only person and makes no request call", async () => {
    serve({ agent: true });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Variants and stock")).toBeTruthy();
    expect(screen.queryByText("Ask for a lower rate")).toBeNull();
    expect(calls("seller_rate_requests")).toHaveLength(0);
    expect(calls("commission_quote")).toHaveLength(0);
  });
});

describe("/settings/commission", () => {
  it("lists requests with status, rates, reason and the staff reason", async () => {
    serve({
      items: () => [
        req(),
        req({
          id: 6,
          product_title: "Red Jug",
          status: "rejected",
          proposed_bps: 50,
          decision_reason: "Too low for this category",
          decided_at: "2026-12-11T10:00:00Z",
        }),
        req({ id: 5, product_title: "Green Bowl", status: "approved" }),
        req({ id: 4, product_title: "Old Lamp", status: "withdrawn" }),
      ],
    });
    const user = userEvent.setup();
    renderApp("/settings/commission");
    expect(await screen.findByText("Red Jug")).toBeTruthy();
    expect(screen.getByText(/You can ask for a lower rate on a product/)).toBeTruthy();
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(screen.getByText("Not approved")).toBeTruthy();
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getByText("Withdrawn")).toBeTruthy();
    expect(screen.getByText(/Asked for 0\.5% \(rate at the time: 2%\)/)).toBeTruthy();
    expect(screen.getByText(/Reply from Korzapp: Too low for this category/)).toBeTruthy();
    // Only the pending one can be withdrawn.
    const buttons = screen.getAllByRole("button", { name: "Withdraw request" });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0]!);
    await waitFor(() => expect(calls("seller_withdraw_rate_request")).toHaveLength(1));
    expect(calls("seller_rate_requests")[0]![1]).toEqual({ p_limit: 100 });
  });

  it("makes no call and shows no list to a delivery-agent-only person", async () => {
    serve({ agent: true });
    renderApp("/settings/commission");
    expect(
      await screen.findByText(
        "Your account is for deliveries. Orders to deliver are under Orders.",
      ),
    ).toBeTruthy();
    expect(calls("seller_rate_requests")).toHaveLength(0);
  });
});

describe("commission notifications", () => {
  const n = (over: Partial<SellerNotification> & Record<string, unknown>) => ({
    id: "n",
    read: true,
    created_at: "2026-12-15T10:00:00Z",
    entity_type: "seller",
    entity_id: SELLER,
    kind: "commission_change",
    params: {},
    ...over,
  });

  it("renders readable text for both kinds", async () => {
    serve({
      notifications: [
        n({
          id: "n1",
          params: {
            rate_bps: 150,
            scope: "category",
            valid_from: "2099-01-01T00:00:00Z",
            listings: 12,
          },
        }),
        n({
          id: "n2",
          params: {
            rate_bps: 150,
            scope: "platform",
            valid_from: "2020-01-01T00:00:00Z",
            listings: 3,
          },
        }),
        n({
          id: "n3",
          kind: "commission_request_decided",
          entity_type: "product",
          entity_id: PID,
          params: {
            decision: "approved",
            proposed_bps: 150,
            request_id: 7,
            valid_from: "2099-02-01T00:00:00Z",
          },
        }),
        n({
          id: "n4",
          kind: "commission_request_decided",
          entity_type: "product",
          entity_id: PID,
          params: { decision: "rejected", proposed_bps: 50, request_id: 6 },
        }),
      ],
    });
    renderApp("/notifications");
    expect(
      await screen.findByText(/changes to 1\.5% on 12 of your listings from .*2099/),
    ).toBeTruthy();
    expect(
      screen.getByText("Commission rate changes to 1.5% on 3 of your listings from now."),
    ).toBeTruthy();
    expect(screen.getByText("Your request for 1.5% was approved")).toBeTruthy();
    expect(screen.getByText(/The new rate applies from .*2099/)).toBeTruthy();
    expect(screen.getByText("Your request for 0.5% was not approved")).toBeTruthy();
    expect(screen.queryByText(/undefined|\{rate\}/)).toBeNull();
  });

  it("opens the requests page for a rejected decision", async () => {
    serve({
      notifications: [
        n({
          id: "n4",
          kind: "commission_request_decided",
          entity_type: "product",
          entity_id: PID,
          params: { decision: "rejected", proposed_bps: 50, request_id: 6 },
        }),
      ],
    });
    const user = userEvent.setup();
    const { router } = renderApp("/notifications");
    await user.click(await screen.findByText("Your request for 0.5% was not approved"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/commission"));
  });

  it("treats a missing valid_from as now and never prints undefined", () => {
    const p = commissionParamsOf(n({ params: { rate_bps: 100 } }) as SellerNotification, "en");
    expect(p.now).toBe("yes");
    expect(p.rate).toBe("1");
    expect(p.count).toBe("");
  });
});
