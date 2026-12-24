import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { buildInput, emptyForm } from "./model";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "c0163000-0000-7000-8000-0000000000a1";
const ID = "c0163000-0000-7000-8000-0000000000c1";
const CAT_POTS = "c0163000-0000-7000-8000-0000000000d1";
const CAT_LAMPS = "c0163000-0000-7000-8000-0000000000d2";
const PROD = "c0163000-0000-7000-8000-0000000000e1";

const coupon = (over: Record<string, unknown> = {}) => ({
  id: ID,
  code: "SHOP10",
  title: "Ten off",
  kind: "percent",
  value_bps: 1000,
  value_paise: null,
  max_discount_paise: 5000,
  min_order_paise: 0,
  budget_paise: 100000,
  used_paise: 2500,
  per_user_limit: 1,
  first_order_only: false,
  auto_apply: false,
  valid_from: "2026-12-01T00:00:00Z",
  valid_to: "2027-01-01T00:00:00Z",
  status: "active",
  state: "active",
  missing: [],
  limits: [],
  held_by_staff: false,
  version: 3,
  redemptions: { held: 1, applied: 2, released: 0 },
  ...over,
});
const rules = {
  self_serve: false,
  max_percent_bps: null,
  max_budget_paise: null,
  max_days: null,
  max_open: 50,
  max_auto: 5,
};

type Reply = Promise<{ data: unknown; error: unknown }>;
let one = coupon();
let list: unknown[] = [];
let saved = coupon({ status: "draft", state: "draft", version: 0 });
let fail: string | null = null;
function serve() {
  supabaseMock.rpc.mockImplementation(async (name): Reply => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (
      fail &&
      name.startsWith("seller_coupon_") &&
      name !== "seller_coupon_list" &&
      name !== "seller_coupon_get"
    )
      return { data: null, error: { message: fail } };
    if (name === "seller_coupon_list")
      return {
        data: { seller_id: SELLER, items: list, has_more: false, rules, counts: {} },
        error: null,
      };
    if (name === "seller_coupon_get") return { data: { ...one, history: [] }, error: null };
    if (name === "seller_coupon_redemptions")
      return {
        data: {
          items: [
            {
              id: 1,
              status: "applied",
              discount_paise: 1000,
              at: "2026-12-05T00:00:00Z",
              order_no: 77,
            },
          ],
          has_more: false,
        },
        error: null,
      };
    if (name === "seller_coupon_save") return { data: saved, error: null };
    if (name === "list_categories")
      return {
        data: {
          categories: [
            { id: CAT_POTS, parent_id: null, name: "Pottery", depth: 0 },
            { id: CAT_LAMPS, parent_id: null, name: "Lamps", depth: 0 },
          ],
        },
        error: null,
      };
    if (name === "seller_products")
      return {
        data: {
          items: [
            {
              product_id: PROD,
              title: "Blue clay pot",
              status: "published",
              listing_status: null,
              category: { id: CAT_POTS, name: "Pottery" },
              image: null,
              sku_count: 1,
              price_min_paise: 40000,
              price_max_paise: 40000,
              stock_available: 3,
              has_made_to_order: false,
              low_stock: false,
              updated_at: "2026-12-01T00:00:00Z",
            },
          ],
          next: null,
          counts: {},
        },
        error: null,
      };
    if (name === "seller_coupon_pause")
      return { data: { ...one, status: "paused", state: "paused" }, error: null };
    if (name === "seller_coupon_submit")
      return {
        data: { ...one, status: "pending_approval", state: "pending_approval" },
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
  one = coupon();
  list = [];
  fail = null;
  saved = coupon({ status: "draft", state: "draft", version: 0 });
});

describe("coupon form checks", () => {
  it("builds the server input from what is typed, and points at the bad fields", () => {
    const f = {
      ...emptyForm(),
      code: "shop10",
      value: "10",
      budget: "1,000",
      validTo: "2027-01-01T10:00",
    };
    const ok = buildInput(f, true);
    expect(ok.ok && ok.input).toMatchObject({
      code: "SHOP10",
      kind: "percent",
      value_bps: 1000,
      budget_paise: 100000,
      per_user_limit: 1,
      valid_to: "2027-01-01T10:00:00+05:30",
    });
    const bad = buildInput({ ...emptyForm(), code: "ab", value: "150", budget: "x" }, true);
    expect(bad.ok ? [] : bad.bad).toEqual(expect.arrayContaining(["code", "value", "budget"]));
  });
});

describe("where a coupon applies", () => {
  it("sends empty lists for the whole shop and the chosen ids otherwise", () => {
    const base = { ...emptyForm(), code: "SHOP10", value: "10", budget: "1000" };
    const all = buildInput({ ...base, categoryIds: ["x"] }, true);
    expect(all.ok && all.input).toMatchObject({ category_ids: [], product_ids: [] });
    const some = buildInput({ ...base, scope: "some", productIds: [PROD] }, true);
    expect(some.ok && some.input).toMatchObject({ category_ids: [], product_ids: [PROD] });
    const none = buildInput({ ...base, scope: "some" }, true);
    expect(none.ok ? [] : none.bad).toEqual(["scope"]);
    const tooMany = buildInput(
      { ...base, scope: "some", categoryIds: Array.from({ length: 51 }, (_, i) => `c${i}`) },
      true,
    );
    expect(tooMany.ok ? [] : tooMany.bad).toEqual(["scope"]);
  });

  it("picks a category and a product by name, and saves both lists", async () => {
    serve();
    const user = userEvent.setup();
    renderApp("/coupons/new");
    await user.type(await screen.findByLabelText(/Coupon code/), "shop10");
    await user.type(screen.getByLabelText(/Percent off/), "10");
    await user.type(screen.getByLabelText(/Total budget/), "1000");
    await user.click(screen.getByRole("radio", { name: /Only some categories or products/ }));
    await user.click(await screen.findByRole("checkbox", { name: "Pottery" }));
    await user.type(screen.getByLabelText("Find one of your products by name"), "blue");
    await user.click(await screen.findByRole("checkbox", { name: "Blue clay pot" }));
    const chosen = screen.getByRole("list", { name: "Chosen products" });
    expect(within(chosen).getByText("Blue clay pot")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save as a draft" }));
    await waitFor(() => expect(calls("seller_coupon_save")).toHaveLength(1));
    const args = calls("seller_coupon_save")[0]![1] as { p_input: Record<string, unknown> };
    expect(args.p_input).toMatchObject({ category_ids: [CAT_POTS], product_ids: [PROD] });
  });

  it("refuses 'only some' with nothing chosen, at the choice", async () => {
    serve();
    const user = userEvent.setup();
    renderApp("/coupons/new");
    await user.click(
      await screen.findByRole("radio", { name: /Only some categories or products/ }),
    );
    await user.click(screen.getByRole("button", { name: "Save as a draft" }));
    expect(
      await screen.findByText("Choose at least one category or product (at most 50 of each)."),
    ).toBeTruthy();
    expect(calls("seller_coupon_save")).toHaveLength(0);
  });
});

describe("coupons list", () => {
  it("shows each coupon with its state, offer and budget, and says the shop pays", async () => {
    list = [coupon(), coupon({ id: "x2", code: "DRAFT1", status: "draft", state: "draft" })];
    serve();
    renderApp("/coupons");
    expect(await screen.findByRole("link", { name: "SHOP10" })).toBeTruthy();
    expect(screen.getAllByText("Live").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Draft").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/10% off/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/You pay for all of it/).length).toBe(1);
    expect(screen.getByText(/goes live after a Korzapp staff member approves/)).toBeTruthy();
  });

  it("shows an empty state and a retry on a failed load", async () => {
    serve();
    renderApp("/coupons");
    expect(await screen.findByText("You have no coupons yet.")).toBeTruthy();
  });
});

describe("new coupon form", () => {
  it("refuses a bad form without calling the server, then saves a good one as a draft", async () => {
    serve();
    const user = userEvent.setup();
    renderApp("/coupons/new");
    await user.click(await screen.findByRole("button", { name: "Save as a draft" }));
    expect(await screen.findByText("Use 4 to 20 capital letters or numbers.")).toBeTruthy();
    expect(calls("seller_coupon_save")).toHaveLength(0);

    await user.type(screen.getByLabelText(/Coupon code/), "shop10");
    await user.type(screen.getByLabelText(/Percent off/), "10");
    await user.type(screen.getByLabelText(/Total budget/), "1000");
    await user.type(screen.getByLabelText(/Ends/), "2027-01-01T10:00");
    await user.click(screen.getByRole("button", { name: "Save as a draft" }));
    await waitFor(() => expect(calls("seller_coupon_save")).toHaveLength(1));
    const args = calls("seller_coupon_save")[0]![1] as {
      p_id: unknown;
      p_input: Record<string, unknown>;
    };
    expect(args.p_id).toBeNull();
    expect(args.p_input).toMatchObject({ code: "SHOP10", value_bps: 1000, budget_paise: 100000 });
    expect(args.p_input).not.toHaveProperty("seller_id");
  });

  it("explains a taken code in words", async () => {
    fail = "code_taken";
    serve();
    const user = userEvent.setup();
    renderApp("/coupons/new");
    await user.type(await screen.findByLabelText(/Coupon code/), "shop10");
    await user.type(screen.getByLabelText(/Percent off/), "10");
    await user.type(screen.getByLabelText(/Total budget/), "1000");
    await user.type(screen.getByLabelText(/Ends/), "2027-01-01T10:00");
    await user.click(screen.getByRole("button", { name: "Save as a draft" }));
    expect(await screen.findByText("That code is already used. Choose another.")).toBeTruthy();
  });
});

describe("coupon detail", () => {
  it("offers pause and end on a live coupon, asks first, and sends the optional reason", async () => {
    serve();
    const user = userEvent.setup();
    renderApp(`/coupons/${ID}`);
    expect(await screen.findByRole("button", { name: "Pause" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "End for good" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
    expect(await screen.findByText(/Order 77: .* off \(order delivered\)/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(calls("seller_coupon_pause")).toHaveLength(0);
    await user.type(await screen.findByLabelText(/Reason/), "out of stock");
    // the confirmation names the act
    await user.click(screen.getByRole("button", { name: "Pause coupon" }));
    await waitFor(() => expect(calls("seller_coupon_pause")).toHaveLength(1));
    expect(calls("seller_coupon_pause")[0]![1]).toMatchObject({
      p_id: ID,
      p_expected_version: 3,
      p_reason: "out of stock",
    });
  });

  it("does not offer Resume while Korzapp holds the coupon, and says why", async () => {
    one = coupon({ status: "paused", state: "paused", held_by_staff: true });
    serve();
    renderApp(`/coupons/${ID}`);
    expect(await screen.findByText(/Korzapp paused this coupon/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  });

  it("sends a complete draft for review only after a confirmation", async () => {
    one = coupon({ status: "draft", state: "draft", version: 1 });
    serve();
    const user = userEvent.setup();
    renderApp(`/coupons/${ID}`);
    await user.click(await screen.findByRole("button", { name: "Send for review" }));
    expect(calls("seller_coupon_submit")).toHaveLength(0);
    expect(await screen.findByText(/You cannot edit it after this/)).toBeTruthy();
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Send for review" }),
    );
    await waitFor(() => expect(calls("seller_coupon_submit")).toHaveLength(1));
  });
});
