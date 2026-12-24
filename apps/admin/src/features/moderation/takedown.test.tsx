import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const PID = "d2520000-0000-7000-8000-000000000001";
const prod = (over: Record<string, unknown> = {}) => ({
  product_id: PID,
  seller_id: "s1",
  title: "Blue Pot",
  description: "Hand made clay pot",
  category: { id: "c1", name: "Pottery" },
  hsn_code: "6912",
  origin_country: "IN",
  is_maker_made: true,
  status: "published",
  version: 3,
  review_reason: null,
  skus: [],
  images: [],
  missing: [],
  seller: { id: "s1", display_name: "Img One" },
  own_product: false,
  ...over,
});
const qItem = (n: number) => ({
  product_id: `p-${n}`,
  title: `Waiting ${n}`,
  seller: { id: "s1", display_name: "Img One" },
  category: "Pottery",
  image: null,
  sku_count: 1,
  price_min_paise: 30000,
  price_max_paise: 30000,
  resubmission: false,
  submitted_at: "2026-12-11T01:00:00Z",
});

let product = prod();
let down: Record<string, unknown> = {
  taken_down: false,
  status: "published",
  version: 3,
  reason: null,
  at: null,
  by_you: null,
};
let fail: string | null = null;
const calls = (n: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === n);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  product = prod();
  down = {
    taken_down: false,
    status: "published",
    version: 3,
    reason: null,
    at: null,
    by_you: null,
  };
  fail = null;
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "moderation_product") return { data: product, error: null };
    if (name === "moderation_takedown_state") return { data: down, error: null };
    if (name === "moderation_queue")
      return { data: { items: [qItem(1), qItem(2)], next: null, total: 2 }, error: null };
    if (name === "moderation_flags")
      return { data: { flags: [{ product_id: "p-2", words: ["gucci", "fake"] }] }, error: null };
    if (name === "moderation_find_products")
      return {
        data: {
          items: [
            {
              product_id: PID,
              title: "Blue Pot",
              status: "published",
              version: 3,
              seller: { id: "s1", display_name: "Img One" },
            },
          ],
        },
        error: null,
      };
    if (name === "admin_product_takedown" || name === "admin_product_lift_takedown") {
      if (fail) return { data: null, error: { message: fail } };
      return { data: { product_id: PID, status: "paused", version: 4 }, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
});

describe("banned-word flags", () => {
  it("shows a Banned word chip only on the flagged queue row", async () => {
    renderApp("/moderation");
    expect(await screen.findAllByText("Waiting 2")).not.toHaveLength(0);
    expect((await screen.findAllByText("Banned word: gucci, fake")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Banned word:/)).toHaveLength(2); // table row and phone card of ONE product
    expect(calls("moderation_flags")[0]![1]).toEqual({ p_product_ids: ["p-1", "p-2"] });
  });

  it("still lists the queue when the flag read fails", async () => {
    supabaseMock.rpc.mockImplementation(async (name) => {
      if (name === "holds_permission") return { data: true, error: null };
      if (name === "moderation_queue")
        return { data: { items: [qItem(1)], next: null, total: 1 }, error: null };
      return { data: null, error: { message: "boom" } };
    });
    renderApp("/moderation");
    expect(await screen.findAllByText("Waiting 1")).not.toHaveLength(0);
    expect(screen.queryByText(/Banned word:/)).toBeNull();
  });
});

describe("find a product", () => {
  it("searches by title once two letters are typed", async () => {
    const user = userEvent.setup();
    renderApp("/moderation");
    await user.click(await screen.findByRole("tab", { name: "Find a product" }));
    expect(screen.getByText("Type a product title to find a product.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Product title/), "bl");
    expect(await screen.findByRole("link", { name: "Blue Pot" })).toBeTruthy();
    expect(calls("moderation_find_products")[0]![1]).toEqual({ p_query: "bl", p_status: null });
  });
});

describe("takedown", () => {
  it("needs a reason, confirms, then takes a published product down", async () => {
    const user = userEvent.setup();
    renderApp(`/moderation/${PID}`);
    const open = await screen.findByRole("button", { name: "Take down" });
    await user.click(open);
    expect(calls("admin_product_takedown")).toHaveLength(0);
    expect(await screen.findByText(/Write a reason of at least 5 characters/)).toBeTruthy();
    await user.type(
      screen.getByLabelText(/Reason \(the shop sees this\)/),
      "Counterfeit claim, ticket 12",
    );
    await user.click(open);
    const dialog = await screen.findByRole("alertdialog");
    expect(calls("admin_product_takedown")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Take down" }));
    await waitFor(() => expect(calls("admin_product_takedown")).toHaveLength(1));
    expect(calls("admin_product_takedown")[0]![1]).toEqual({
      p_product_id: PID,
      p_reason: "Counterfeit claim, ticket 12",
      p_expected_version: 3,
    });
  });

  it("says why a refusal happened", async () => {
    fail = "maker_checker";
    const user = userEvent.setup();
    renderApp(`/moderation/${PID}`);
    await user.type(
      await screen.findByLabelText(/Reason \(the shop sees this\)/),
      "Counterfeit claim",
    );
    await user.click(screen.getByRole("button", { name: "Take down" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Take down" }));
    expect(
      await within(dialog).findByText("You cannot act on a shop you own or created."),
    ).toBeTruthy();
  });

  it("shows nothing for a product that is not live", async () => {
    product = prod({ status: "draft" });
    renderApp(`/moderation/${PID}`);
    expect(await screen.findByText("Blue Pot")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take down" })).toBeNull();
  });

  it("offers to lift a takedown and shows the reason given to the shop", async () => {
    product = prod({ status: "paused" });
    down = {
      taken_down: true,
      status: "paused",
      version: 3,
      reason: "Counterfeit claim",
      at: "2026-12-11T01:00:00Z",
      by_you: true,
    };
    const user = userEvent.setup();
    renderApp(`/moderation/${PID}`);
    expect(await screen.findByText(/Reason given to the shop: Counterfeit claim/)).toBeTruthy();
    await user.type(screen.getByLabelText(/Reason \(the shop sees this\)/), "Appeal accepted");
    await user.click(screen.getByRole("button", { name: "Lift takedown" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Lift takedown" }));
    await waitFor(() => expect(calls("admin_product_lift_takedown")).toHaveLength(1));
  });

  it("does not offer a takedown on the staff member's own shop", async () => {
    product = prod({ own_product: true });
    renderApp(`/moderation/${PID}`);
    expect(await screen.findByText("Blue Pot")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take down" })).toBeNull();
  });
});
