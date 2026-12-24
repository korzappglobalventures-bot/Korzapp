import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapCmsError } from "./errors";
import { bannerStoragePath, bannerVariantPath, bannerVariantWidths, planBannerSize } from "./image";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const banner = (over: Record<string, unknown> = {}) => ({
  id: "b1",
  image_path: "banners/00000000-0000-4000-8000-000000000001.webp",
  alt_en: "Diwali pots",
  alt_hi: null,
  label_en: null,
  label_hi: null,
  link: "/c/pots",
  is_active: false,
  starts_at: null,
  ends_at: null,
  position: 1,
  version: 3,
  live_now: false,
  ...over,
});
const collection = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  title_en: "New makers",
  title_hi: null,
  kind: "curated",
  is_active: false,
  position: 1,
  version: 2,
  item_count: 1,
  ...over,
});
const home = (banners: unknown[] = [], collections: unknown[] = []) => ({
  banners,
  collections,
  limits: { max_active_banners: 10, collection_max_items: 24 },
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
  supabaseMock.storage.from.mockReturnValue({
    getPublicUrl: (p: string) => ({ data: { publicUrl: `https://files.test/${p}` } }),
  });
});

describe("cms helpers", () => {
  it("maps server codes", () => {
    expect(mapCmsError(new Error("too_many_active"))).toBe("tooManyActive");
    expect(mapCmsError(new Error("stale_version"))).toBe("stale");
    expect(mapCmsError(new Error("collection_full"))).toBe("full");
    expect(mapCmsError(new Error("forbidden"))).toBe("forbidden");
    expect(mapCmsError(new Error("Failed to fetch"))).toBe("network");
  });
  it("plans the banner size without upscaling and builds the only accepted path", () => {
    expect(planBannerSize(3200, 1200)).toEqual({ width: 1600, height: 600 });
    expect(planBannerSize(800, 300)).toEqual({ width: 800, height: 300 });
    expect(bannerStoragePath("abc")).toBe("banners/abc.webp");
    expect(bannerStoragePath("abc", [640, 1280], 1600)).toBe("banners/abc_640-1280-1600.webp");
    expect(bannerStoragePath("abc", [], 500)).toBe("banners/abc.webp");
    expect(bannerVariantPath("abc", 640)).toBe("banners/abc-640.webp");
    expect(bannerVariantWidths(1600)).toEqual([640, 1280]);
    expect(bannerVariantWidths(1000)).toEqual([640]);
    expect(bannerVariantWidths(640)).toEqual([]);
    expect(bannerVariantWidths(50)).toEqual([]);
  });
});

describe("admin home page editor: banners", () => {
  it("shows an empty state when there are no banners", async () => {
    serve({ cms_list_home: () => home() });
    renderApp("/cms");
    expect(await screen.findByText("No banners yet.")).toBeTruthy();
  });

  it("lists a banner and activates it with the version it was loaded at", async () => {
    serve({
      cms_list_home: () => home([banner()]),
      cms_set_banner_active: () => banner({ is_active: true, version: 4, live_now: true }),
    });
    const user = userEvent.setup();
    renderApp("/cms");
    expect(await screen.findByText("Diwali pots")).toBeTruthy();
    expect(screen.getByText("Not shown (inactive)")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(calls("cms_set_banner_active")).toHaveLength(1));
    expect(calls("cms_set_banner_active")[0]![1]).toMatchObject({
      p_id: "b1",
      p_active: true,
      p_expected_version: 3,
    });
    expect(typeof (calls("cms_set_banner_active")[0]![1] as { p_key: string }).p_key).toBe(
      "string",
    );
  });

  it("explains when too many banners are active", async () => {
    serve({
      cms_list_home: () => home([banner()]),
      cms_set_banner_active: () => new Error("too_many_active"),
    });
    const user = userEvent.setup();
    renderApp("/cms");
    await user.click(await screen.findByRole("button", { name: "Activate" }));
    expect(
      await screen.findByText("Too many banners are active. Deactivate one first."),
    ).toBeTruthy();
  });

  it("reorders: moving the second banner up sends the whole new order", async () => {
    serve({
      cms_list_home: () => home([banner(), banner({ id: "b2", alt_en: "Second", position: 2 })]),
      cms_reorder_banners: () => ({ banners: [] }),
    });
    const user = userEvent.setup();
    renderApp("/cms");
    await screen.findByText("Second");
    await user.click(screen.getByRole("button", { name: "Move Second up" }));
    await waitFor(() => expect(calls("cms_reorder_banners")).toHaveLength(1));
    expect(calls("cms_reorder_banners")[0]![1]).toMatchObject({ p_ids: ["b2", "b1"] });
  });

  it("edits a banner without a new picture and sends only the form's fields", async () => {
    serve({
      cms_list_home: () => home([banner()]),
      cms_save_banner: () => banner({ alt_en: "New text", version: 4 }),
    });
    const user = userEvent.setup();
    renderApp("/cms");
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const alt = screen.getByLabelText(/^Description \(English\)/);
    await user.clear(alt);
    await user.type(alt, "New text");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("cms_save_banner")).toHaveLength(1));
    const args = calls("cms_save_banner")[0]![1] as {
      p_id: string;
      p_expected_version: number;
      p_patch: Record<string, unknown>;
    };
    expect(args.p_id).toBe("b1");
    expect(args.p_expected_version).toBe(3);
    expect(args.p_patch).toMatchObject({
      alt_en: "New text",
      link: "/c/pots",
      starts_at: null,
      ends_at: null,
    });
    expect("image_path" in args.p_patch).toBe(false);
  });

  it("will not create a banner without a picture", async () => {
    serve({ cms_list_home: () => home() });
    const user = userEvent.setup();
    renderApp("/cms");
    await user.click(await screen.findByRole("button", { name: "Add a banner" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Choose a picture.")).toBeTruthy();
    expect(calls("cms_save_banner")).toHaveLength(0);
  });

  it("shows a forbidden message to someone without cms.edit", async () => {
    serve({ cms_list_home: () => new Error("forbidden") });
    renderApp("/cms");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("reads and writes the banner window in India time, whatever the browser's zone", async () => {
    serve({
      // 18:30 UTC on 30 Dec is midnight on 31 Dec in India.
      cms_list_home: () => home([banner({ ends_at: "2026-12-30T18:30:00Z" })]),
      cms_save_banner: () => banner({ version: 4 }),
    });
    const user = userEvent.setup();
    renderApp("/cms");
    expect(await screen.findByText(/^Until 31 Dec 2026, 12:00/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect((screen.getByLabelText(/^Show until/) as HTMLInputElement).value).toBe(
      "2026-12-31T00:00",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("cms_save_banner")).toHaveLength(1));
    expect(
      (calls("cms_save_banner")[0]![1] as { p_patch: { ends_at: string } }).p_patch.ends_at,
    ).toBe("2026-12-30T18:30:00.000Z");
  });
});

describe("admin home page editor: collections", () => {
  it("lists collections, labels a deals one, and deactivates a live one", async () => {
    serve({
      cms_list_home: () =>
        home(
          [],
          [
            collection({ is_active: true }),
            collection({
              id: "c2",
              title_en: "Deals of the week",
              kind: "deals",
              position: 2,
              item_count: 3,
            }),
          ],
        ),
      cms_set_collection_active: () => collection({ is_active: false, version: 3 }),
    });
    const user = userEvent.setup();
    renderApp("/cms");
    await user.click(await screen.findByRole("tab", { name: "Collections" }));
    expect(await screen.findByText("Deals of the week")).toBeTruthy();
    expect(screen.getByText("3 products")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(calls("cms_set_collection_active")).toHaveLength(1));
    expect(calls("cms_set_collection_active")[0]![1]).toMatchObject({
      p_id: "c1",
      p_active: false,
      p_expected_version: 2,
    });
  });

  it("creates a deals collection", async () => {
    serve({
      cms_list_home: () => home(),
      cms_save_collection: () => collection({ kind: "deals" }),
    });
    const user = userEvent.setup();
    renderApp("/cms");
    await user.click(await screen.findByRole("tab", { name: "Collections" }));
    await user.click(await screen.findByRole("button", { name: "Add a collection" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Write a title.")).toBeTruthy();
    expect(calls("cms_save_collection")).toHaveLength(0);
    await user.type(screen.getByLabelText(/^Title \(English\)/), "Deals of the week");
    await user.selectOptions(screen.getByLabelText("Kind"), "deals");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("cms_save_collection")).toHaveLength(1));
    expect(calls("cms_save_collection")[0]![1]).toMatchObject({
      p_id: null,
      p_expected_version: null,
      p_patch: { title_en: "Deals of the week", title_hi: null, kind: "deals" },
    });
  });

  it("builds the ordered product list: search, add, then save the whole list", async () => {
    serve({
      cms_list_home: () => home([], [collection()]),
      cms_get_collection: () => ({
        ...collection(),
        items: [{ product_id: "p1", title: "Blue vase", for_sale: true }],
      }),
      cms_find_products: () => ({
        items: [
          {
            product_id: "p2",
            title: "Green jug",
            price_paise: 30000,
            in_stock: true,
            seller: "Cms Shop",
            image_path: null,
          },
        ],
      }),
      cms_set_collection_items: () => ({ ...collection({ version: 3, item_count: 2 }), items: [] }),
    });
    const user = userEvent.setup();
    renderApp("/cms");
    await user.click(await screen.findByRole("tab", { name: "Collections" }));
    await user.click(await screen.findByRole("button", { name: "Products" }));
    expect(await screen.findByText("Blue vase")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Save product list" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.type(screen.getByLabelText(/^Add a product/), "jug");
    await user.click(await screen.findByRole("button", { name: "Add Green jug" }));
    await user.click(screen.getByRole("button", { name: "Save product list" }));
    await waitFor(() => expect(calls("cms_set_collection_items")).toHaveLength(1));
    expect(calls("cms_set_collection_items")[0]![1]).toMatchObject({
      p_id: "c1",
      p_product_ids: ["p1", "p2"],
      p_expected_version: 2,
    });
  });

  it("flags a product that is no longer for sale", async () => {
    serve({
      cms_list_home: () => home([], [collection()]),
      cms_get_collection: () => ({
        ...collection(),
        items: [{ product_id: "p1", title: "Blue vase", for_sale: false }],
      }),
    });
    const user = userEvent.setup();
    renderApp("/cms");
    await user.click(await screen.findByRole("tab", { name: "Collections" }));
    await user.click(await screen.findByRole("button", { name: "Products" }));
    expect(await screen.findByText(/not for sale now/)).toBeTruthy();
  });
});
