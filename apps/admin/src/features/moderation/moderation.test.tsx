import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const PID = "d5900000-0000-7000-8000-000000000002";
const qItem = (n: number, over: Record<string, unknown> = {}) => ({
  product_id: `p-${n}`,
  title: `Waiting ${n}`,
  seller: { id: "s1", display_name: "Img One" },
  category: "Pottery",
  image: null,
  sku_count: 2,
  price_min_paise: 30000,
  price_max_paise: 49900,
  resubmission: false,
  submitted_at: `2026-12-11T0${n}:00:00Z`,
  ...over,
});
const prod = (over: Record<string, unknown> = {}) => ({
  product_id: PID,
  seller_id: "s1",
  title: "Blue Pot",
  description: "Hand made clay pot",
  category: { id: "c1", name: "Pottery" },
  hsn_code: "6912",
  origin_country: "IN",
  is_maker_made: true,
  status: "in_review",
  version: 3,
  review_reason: null,
  skus: [
    {
      sku_id: "k1",
      seller_sku: "POT-1",
      stock_type: "ready",
      lead_time_days: null,
      mrp_paise: 100000,
      selling_paise: 49900,
      active: true,
    },
  ],
  images: [{ id: "m1", path: "product-media/sellers/s1/products/a.webp", alt: null }],
  missing: [],
  seller: { id: "s1", display_name: "Img One" },
  own_product: false,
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

describe("moderation queue", () => {
  it("lists products with seller, price range and a resubmission tag", async () => {
    serve({
      moderation_queue: () => ({
        items: [qItem(1), qItem(2, { resubmission: true })],
        next: null,
        total: 2,
      }),
    });
    renderApp("/moderation");
    expect(await screen.findAllByText("Waiting 1")).not.toHaveLength(0);
    expect(screen.getAllByText(/Img One · Pottery/)).toHaveLength(2);
    expect(screen.getAllByText(/2 variants/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Resubmitted").length).toBeGreaterThan(0);
    expect(screen.getByText("Showing 2 of 2")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Waiting" })).toBeTruthy(); // how long each has waited
    expect(calls("moderation_queue")[0]![1]).toEqual({ p_limit: 25, p_after: null });
  });

  it("loads the next page with the cursor", async () => {
    const cursor = { updated_at: "2026-12-11T01:00:00Z", id: "p-1" };
    serve({
      moderation_queue: (a) =>
        a.p_after
          ? { items: [qItem(2)], next: null, total: 2 }
          : { items: [qItem(1)], next: cursor, total: 2 },
    });
    const user = userEvent.setup();
    renderApp("/moderation");
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findAllByText("Waiting 2")).not.toHaveLength(0);
    expect(screen.getAllByText("Waiting 1").length).toBeGreaterThan(0); // page 1 stays
    expect(
      calls("moderation_queue").find((c) => (c[1] as Record<string, unknown>).p_after)?.[1],
    ).toMatchObject({ p_after: cursor });
  });

  it("says when nothing is waiting, and shows an error rather than an empty queue", async () => {
    serve({ moderation_queue: () => ({ items: [], next: null, total: 0 }) });
    const { unmount } = renderApp("/moderation");
    expect(await screen.findByText("Nothing is waiting for review.")).toBeTruthy();
    unmount();
    serve({ moderation_queue: () => new Error("forbidden") });
    renderApp("/moderation");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText("Nothing is waiting for review.")).toBeNull();
  });
});

describe("bulk approval", () => {
  it("approves the picked listings after one confirmation, with each one's own version", async () => {
    serve({
      moderation_queue: () => ({ items: [qItem(1), qItem(2), qItem(3)], next: null, total: 3 }),
      moderation_flags: () => ({ flags: [{ product_id: "p-3", words: ["gold"] }] }),
      moderation_product: (args) =>
        prod({ product_id: args["p_product_id"], title: "T-" + args["p_product_id"], version: 7 }),
      review_product: (args) =>
        prod({ product_id: args["p_product_id"], status: "published", version: 8 }),
    });
    const user = userEvent.setup();
    renderApp("/moderation");
    await screen.findAllByText("Waiting 1");
    // a listing with a banned word cannot be picked: only 2 are offered
    await user.click(await screen.findByRole("button", { name: "Select all shown (2)" }));
    await user.click(screen.getByRole("button", { name: "Approve and publish 2 listings" }));
    expect(calls("review_product")).toHaveLength(0); // nothing happens before the confirmation
    await user.click(screen.getByRole("button", { name: "Yes, approve and publish 2" }));
    await waitFor(() => expect(calls("review_product")).toHaveLength(2));
    expect(calls("review_product").map((c) => c[1])).toEqual([
      expect.objectContaining({
        p_product_id: "p-1",
        p_decision: "approve",
        p_expected_version: 7,
      }),
      expect.objectContaining({
        p_product_id: "p-2",
        p_decision: "approve",
        p_expected_version: 7,
      }),
    ]);
    expect(await screen.findByText("2 listings approved and published.")).toBeTruthy();
  });
});

describe("moderation review", () => {
  it("shows the photos, details and variants", async () => {
    serve({ moderation_product: () => prod() });
    renderApp(`/moderation/${PID}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Blue Pot" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Listings waiting for review" })).toBeTruthy();
    expect(screen.getByText("India")).toBeTruthy(); // country of origin in words, not "IN"
    expect(screen.getByText("Hand made clay pot")).toBeTruthy();
    expect(screen.getByText("6912")).toBeTruthy();
    expect(screen.getByText(/POT-1/)).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("src")).toMatch(
      /\/storage\/v1\/object\/public\/product-media\/sellers\/s1\/products\/a\.webp$/,
    );
    expect(calls("moderation_product")[0]![1]).toEqual({ p_product_id: PID });
  });

  it("approves with the version it loaded", async () => {
    serve({
      moderation_product: () => prod(),
      review_product: () => prod({ status: "published", version: 4 }),
    });
    const user = userEvent.setup();
    renderApp(`/moderation/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Approve and publish" }));
    await waitFor(() => expect(calls("review_product")).toHaveLength(1));
    expect(calls("review_product")[0]![1]).toMatchObject({
      p_product_id: PID,
      p_decision: "approve",
      p_reason: null,
      p_expected_version: 3,
    });
    expect(await screen.findByText(/not waiting for review/)).toBeTruthy();
    expect(await screen.findByText("Product approved.")).toBeTruthy(); // the toast
  });

  it("needs a reason to reject, then sends it", async () => {
    serve({
      moderation_product: () => prod(),
      review_product: () => prod({ status: "rejected", version: 4 }),
    });
    const user = userEvent.setup();
    renderApp(`/moderation/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    expect(await screen.findByText("Write a reason first.")).toBeTruthy();
    const box = screen.getByLabelText("Reason (shown to the seller)");
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(box);
    expect(calls("review_product")).toHaveLength(0);
    await user.type(box, "Photos are blurry");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Photos are blurry")).toBeTruthy();
    expect(calls("review_product")).toHaveLength(0); // nothing is sent before the red confirmation
    await user.click(within(dialog).getByRole("button", { name: "Reject listing" }));
    await waitFor(() => expect(calls("review_product")).toHaveLength(1));
    expect(calls("review_product")[0]![1]).toMatchObject({
      p_decision: "reject",
      p_reason: "Photos are blurry",
    });
  });

  it("explains a maker-checker refusal", async () => {
    serve({ moderation_product: () => prod(), review_product: () => new Error("maker_checker") });
    const user = userEvent.setup();
    renderApp(`/moderation/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Approve and publish" }));
    expect(await screen.findByText("You cannot review your own product.")).toBeTruthy();
  });

  it("hides the decision on the moderator's own product and on products not in review", async () => {
    serve({ moderation_product: () => prod({ own_product: true }) });
    const { unmount } = renderApp(`/moderation/${PID}`);
    expect(await screen.findByText(/your own product/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve and publish" })).toBeNull();
    unmount();
    serve({ moderation_product: () => prod({ status: "published" }) });
    renderApp(`/moderation/${PID}`);
    expect(await screen.findByText(/not waiting for review/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve and publish" })).toBeNull();
  });

  it("shows not-found", async () => {
    serve({ moderation_product: () => new Error("not_found") });
    renderApp(`/moderation/${PID}`);
    expect(await screen.findByText("This product was not found")).toBeTruthy();
  });
});
