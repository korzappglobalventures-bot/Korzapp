import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { photoUndo } from "./image-section";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));
// jsdom has no createImageBitmap or canvas encoding: the compressor is replaced, the upload path is what is under test.
// A 1000 px wide photo with one 640 px variant (the 1280 px size is skipped because it is wider than the original).
const variantPlan = vi.hoisted(() => ({ variants: [640] as number[] }));
vi.mock("./product-image", async (orig) => ({
  ...(await orig<typeof import("./product-image")>()),
  compressProductImageSet: vi.fn(async (file: File) => {
    if (!file.type.startsWith("image/")) {
      const { ImageError } = await import("./product-image");
      throw new ImageError("type");
    }
    return {
      original: new Blob(["webp"], { type: "image/webp" }),
      width: 1000,
      variants: variantPlan.variants.map((width) => ({
        width,
        blob: new Blob(["v"], { type: "image/webp" }),
      })),
    };
  }),
}));

const SELLER = "5e580000-0000-7000-8000-000000000001";
const PID = "d5800000-0000-7000-8000-000000000001";
const product = (over: Record<string, unknown> = {}) => ({
  product_id: PID,
  seller_id: SELLER,
  title: "Blue Pot",
  description: null,
  category: { id: "cat-1", name: "Pottery" },
  hsn_code: "6912",
  origin_country: "IN",
  is_maker_made: true,
  status: "draft",
  version: 1,
  review_reason: null,
  listing_status: null,
  skus: [],
  images: [],
  can_edit: true,
  can_submit: false,
  missing: ["sku", "image"],
  ...over,
});
const image = (n: number) => ({
  id: `m-${n}`,
  path: `product-media/sellers/${SELLER}/products/img-${n}.webp`,
  alt: null,
  position: n,
});

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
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
  photoUndo.ms = 20;
});

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  variantPlan.variants = [640];
});

// The shared FileInput hides the native input beside its button: find the inputs through the buttons.
async function photoInput(): Promise<HTMLInputElement> {
  await screen.findByText("Choose photos");
  return document.querySelector("input[type=file][multiple]") as HTMLInputElement;
}
async function replaceInput(n: number): Promise<HTMLInputElement> {
  const button = await screen.findByRole("button", { name: `Replace photo ${n}` });
  return button.parentElement!.querySelector("input[type=file]") as HTMLInputElement;
}

describe("product photos", () => {
  it("shows the photos with a public URL and marks the first as main", async () => {
    serve({ seller_get_product: () => product({ images: [image(0), image(1)] }) });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("Main photo")).toBeTruthy();
    const imgs = screen.getAllByRole("img");
    expect(imgs[0]?.getAttribute("src")).toMatch(
      /\/storage\/v1\/object\/public\/product-media\/sellers\/.+\/img-0\.webp$/,
    );
    expect(imgs).toHaveLength(2);
  });

  it("asks for a photo when there is none", async () => {
    serve({ seller_get_product: () => product() });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("No photos yet. Add at least one clear photo.")).toBeTruthy();
    expect(screen.getByText("Add at least one photo")).toBeTruthy();
  });

  it("uploads a shrunk WebP to product-media, then records it", async () => {
    const upload = vi.fn(async (path: string, _blob?: Blob, _options?: unknown) => ({
      data: { path },
      error: null,
    }));
    supabaseMock.storage.from.mockReturnValue({ upload } as never);
    serve({
      seller_get_product: () => product(),
      seller_add_product_image: () => product({ images: [image(0)], missing: ["sku"] }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.upload(await photoInput(), new File(["x"], "pot.jpg", { type: "image/jpeg" }));
    await user.type(screen.getByLabelText(/What the photo shows/), "A blue pot");
    await user.click(screen.getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(calls("seller_add_product_image")).toHaveLength(1));
    expect(supabaseMock.storage.from).toHaveBeenCalledWith("product-media");
    // the variant first, the original last: the original's name lists the variants that exist
    expect(upload).toHaveBeenCalledTimes(2);
    const variant = String(upload.mock.calls[0]![0]);
    const path = String(upload.mock.calls[1]![0]);
    expect(variant).toMatch(new RegExp(`^sellers/${SELLER}/products/[0-9a-f-]{36}-640\\.webp$`));
    expect(path).toMatch(new RegExp(`^sellers/${SELLER}/products/[0-9a-f-]{36}_640-1000\\.webp$`));
    for (const call of upload.mock.calls)
      expect(call[2]).toMatchObject({
        contentType: "image/webp",
        upsert: false,
        cacheControl: "31536000",
      });
    expect(calls("seller_add_product_image")[0]![1]).toMatchObject({
      p_product_id: PID,
      p_storage_path: path,
      p_alt_text: "A blue pot",
    });
    expect(await screen.findByText("Main photo")).toBeTruthy();
  });

  it("refuses a file that is not a photo without uploading", async () => {
    const upload = vi.fn();
    supabaseMock.storage.from.mockReturnValue({ upload } as never);
    serve({ seller_get_product: () => product() });
    const user = userEvent.setup({ applyAccept: false });
    renderApp(`/products/${PID}`);
    await user.upload(await photoInput(), new File(["x"], "a.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Upload photo" }));
    expect(await screen.findByText("Choose a photo (JPG, PNG or WebP).")).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
  });

  it("removes a photo", async () => {
    serve({
      seller_get_product: () => product({ images: [image(0)] }),
      seller_remove_product_image: () => product({ images: [] }),
    });
    const user = userEvent.setup();
    renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Remove 1" }));
    await user.click(await screen.findByRole("button", { name: "Remove photo" }));
    await waitFor(() => expect(calls("seller_remove_product_image")).toHaveLength(1));
    expect(calls("seller_remove_product_image")[0]![1]).toMatchObject({ p_media_id: "m-0" });
    expect(await screen.findByText("No photos yet. Add at least one clear photo.")).toBeTruthy();
  });

  it("hides a removed photo at once and deletes it only after the wait, or when the page is left", async () => {
    photoUndo.ms = 60_000;
    serve({
      seller_get_product: () => product({ images: [image(0)] }),
      seller_remove_product_image: () => product({ images: [] }),
    });
    const user = userEvent.setup();
    const { unmount } = renderApp(`/products/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Remove 1" }));
    await user.click(await screen.findByRole("button", { name: "Remove photo" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove 1" })).toBeNull());
    expect(calls("seller_remove_product_image")).toHaveLength(0);
    unmount();
    await waitFor(() => expect(calls("seller_remove_product_image")).toHaveLength(1));
  });

  it("hides upload and remove while the product is in review", async () => {
    serve({
      seller_get_product: () =>
        product({ status: "in_review", can_edit: false, images: [image(0)], missing: [] }),
    });
    renderApp(`/products/${PID}`);
    await screen.findByText("Main photo");
    expect(screen.queryByRole("button", { name: "Upload photo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove 1" })).toBeNull();
  });

  it("stops offering uploads at 8 photos", async () => {
    serve({
      seller_get_product: () => product({ images: Array.from({ length: 8 }, (_, i) => image(i)) }),
    });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("You have added the maximum of 8 photos.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upload photo" })).toBeNull();
  });

  describe("management", () => {
    const two = () => product({ images: [image(0), image(1)], missing: ["sku"] });

    it("moves a photo and sends every id in the new order", async () => {
      serve({
        seller_get_product: () => two(),
        seller_reorder_product_images: () =>
          product({ images: [image(1), image(0)], missing: ["sku"] }),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.click(await screen.findByRole("button", { name: "Move later 1" }));
      await waitFor(() => expect(calls("seller_reorder_product_images")).toHaveLength(1));
      expect(calls("seller_reorder_product_images")[0]![1]).toMatchObject({
        p_product_id: PID,
        p_media_ids: ["m-1", "m-0"],
      });
    });

    it("makes a later photo the main one", async () => {
      serve({
        seller_get_product: () => two(),
        seller_reorder_product_images: () =>
          product({ images: [image(1), image(0)], missing: ["sku"] }),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.click(await screen.findByRole("button", { name: "Make main 2" }));
      await waitFor(() => expect(calls("seller_reorder_product_images")).toHaveLength(1));
      expect(calls("seller_reorder_product_images")[0]![1]).toMatchObject({
        p_media_ids: ["m-1", "m-0"],
      });
      expect(screen.queryByRole("button", { name: "Make main 1" })).toBeNull();
    });

    it("deletes the file after the photo is removed", async () => {
      const remove = vi.fn(async (_paths: string[]) => ({ data: [], error: null }));
      supabaseMock.storage.from.mockReturnValue({ remove } as never);
      serve({
        seller_get_product: () => two(),
        seller_remove_product_image: () => product({ images: [image(0)], missing: ["sku"] }),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.click(await screen.findByRole("button", { name: "Remove 2" }));
      await user.click(await screen.findByRole("button", { name: "Remove photo" }));
      await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
      expect(remove.mock.calls[0]![0]).toEqual([`sellers/${SELLER}/products/img-1.webp`]);
    });

    it("deletes the variant files of a photo that has them", async () => {
      const uuid = "0a0a0a0a-0000-4000-8000-000000000001";
      const flagged = {
        id: "m-9",
        path: `product-media/sellers/${SELLER}/products/${uuid}_640-1280-1450.webp`,
        alt: null,
        position: 1,
      };
      const remove = vi.fn(async (_paths: string[]) => ({ data: [], error: null }));
      supabaseMock.storage.from.mockReturnValue({ remove } as never);
      serve({
        seller_get_product: () => product({ images: [image(0), flagged], missing: ["sku"] }),
        seller_remove_product_image: () => product({ images: [image(0)], missing: ["sku"] }),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.click(await screen.findByRole("button", { name: "Remove 2" }));
      await user.click(await screen.findByRole("button", { name: "Remove photo" }));
      await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
      expect(remove.mock.calls[0]![0]).toEqual([
        `sellers/${SELLER}/products/${uuid}_640-1280-1450.webp`,
        `sellers/${SELLER}/products/${uuid}-640.webp`,
        `sellers/${SELLER}/products/${uuid}-1280.webp`,
      ]);
    });

    it("keeps the file when the server refuses the removal", async () => {
      const remove = vi.fn();
      supabaseMock.storage.from.mockReturnValue({ remove } as never);
      serve({
        seller_get_product: () => two(),
        seller_remove_product_image: () => new Error("not_editable"),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.click(await screen.findByRole("button", { name: "Remove 2" }));
      await user.click(await screen.findByRole("button", { name: "Remove photo" }));
      expect(
        (await screen.findAllByText("Photos cannot be changed in this status.")).length,
      ).toBeGreaterThan(0);
      expect(remove).not.toHaveBeenCalled();
    });

    it("deletes an uploaded file that the server did not record", async () => {
      const upload = vi.fn(async (path: string) => ({ data: { path }, error: null }));
      const remove = vi.fn(async (_paths: string[]) => ({ data: [], error: null }));
      supabaseMock.storage.from.mockReturnValue({ upload, remove } as never);
      serve({
        seller_get_product: () => product(),
        seller_add_product_image: () => new Error("too_many_images"),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.upload(await photoInput(), new File(["x"], "pot.jpg", { type: "image/jpeg" }));
      await user.click(screen.getByRole("button", { name: "Upload photo" }));
      await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
      // the original and its variant are both deleted
      expect(remove.mock.calls[0]![0]).toEqual([
        upload.mock.calls[1]![0],
        upload.mock.calls[0]![0],
      ]);
    });

    it("still saves the photo when a variant fails to upload, without an error", async () => {
      const upload = vi.fn(async (path: string) =>
        /-640\.webp$/.test(path)
          ? { data: null, error: { message: "boom" } }
          : { data: { path }, error: null },
      );
      supabaseMock.storage.from.mockReturnValue({ upload } as never);
      serve({
        seller_get_product: () => product(),
        seller_add_product_image: () => product({ images: [image(0)], missing: ["sku"] }),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.upload(await photoInput(), new File(["x"], "pot.jpg", { type: "image/jpeg" }));
      await user.click(screen.getByRole("button", { name: "Upload photo" }));
      await waitFor(() => expect(calls("seller_add_product_image")).toHaveLength(1));
      // the name lists no variant: a plain original
      expect(
        String(
          (calls("seller_add_product_image")[0]![1] as { p_storage_path: string }).p_storage_path,
        ),
      ).toMatch(new RegExp(`^sellers/${SELLER}/products/[0-9a-f-]{36}\\.webp$`));
      expect(await screen.findByText("Main photo")).toBeTruthy();
    });

    it("removes the uploaded variants when the original fails to upload", async () => {
      const upload = vi.fn(async (path: string) =>
        /-640\.webp$/.test(path)
          ? { data: { path }, error: null }
          : { data: null, error: { message: "boom" } },
      );
      const remove = vi.fn(async (_paths: string[]) => ({ data: [], error: null }));
      supabaseMock.storage.from.mockReturnValue({ upload, remove } as never);
      serve({ seller_get_product: () => product() });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.upload(await photoInput(), new File(["x"], "pot.jpg", { type: "image/jpeg" }));
      await user.click(screen.getByRole("button", { name: "Upload photo" }));
      await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
      expect(remove.mock.calls[0]![0]).toEqual([upload.mock.calls[0]![0]]);
      expect(calls("seller_add_product_image")).toHaveLength(0);
    });

    it("adds several photos one after the other and shows each state", async () => {
      const upload = vi.fn(async (path: string) => ({ data: { path }, error: null }));
      supabaseMock.storage.from.mockReturnValue({ upload } as never);
      serve({
        seller_get_product: () => product(),
        seller_add_product_image: () => product({ images: [image(0)], missing: ["sku"] }),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.upload(await photoInput(), [
        new File(["x"], "a.jpg", { type: "image/jpeg" }),
        new File(["y"], "b.jpg", { type: "image/jpeg" }),
      ]);
      await user.click(screen.getByRole("button", { name: "Upload photo" }));
      await waitFor(() => expect(calls("seller_add_product_image")).toHaveLength(2));
      expect(await screen.findByText("a.jpg: added")).toBeTruthy();
      expect(screen.getByText("b.jpg: added")).toBeTruthy();
    });

    it("replaces a photo in place: add the new one, remove the old one, restore the position", async () => {
      const upload = vi.fn(async (path: string) => ({ data: { path }, error: null }));
      const remove = vi.fn(async (_paths: string[]) => ({ data: [], error: null }));
      supabaseMock.storage.from.mockReturnValue({ upload, remove } as never);
      const fresh = {
        id: "m-new",
        path: `product-media/sellers/${SELLER}/products/new.webp`,
        alt: null,
        position: 2,
      };
      serve({
        seller_get_product: () => two(),
        seller_add_product_image: () => product({ images: [image(0), image(1), fresh] }),
        seller_remove_product_image: () => product({ images: [image(1), fresh] }),
        seller_reorder_product_images: () => product({ images: [fresh, image(1)] }),
      });
      const user = userEvent.setup();
      renderApp(`/products/${PID}`);
      await user.upload(await replaceInput(1), new File(["x"], "new.jpg", { type: "image/jpeg" }));
      await waitFor(() => expect(calls("seller_reorder_product_images")).toHaveLength(1));
      expect(calls("seller_remove_product_image")[0]![1]).toMatchObject({ p_media_id: "m-0" });
      expect(calls("seller_reorder_product_images")[0]![1]).toMatchObject({
        p_media_ids: ["m-new", "m-1"],
      });
      expect(remove.mock.calls[0]![0]).toEqual([`sellers/${SELLER}/products/img-0.webp`]);
    });

    it("offers no ordering, replacing or removing while the product is in review", async () => {
      serve({
        seller_get_product: () =>
          product({
            status: "in_review",
            can_edit: false,
            images: [image(0), image(1)],
            missing: [],
          }),
      });
      renderApp(`/products/${PID}`);
      await screen.findByText("Main photo");
      expect(screen.queryByRole("button", { name: "Move later 1" })).toBeNull();
      expect(screen.queryByLabelText("Replace photo 1")).toBeNull();
    });
  });
});
