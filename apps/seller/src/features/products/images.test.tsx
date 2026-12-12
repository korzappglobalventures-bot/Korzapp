import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));
// jsdom has no createImageBitmap or canvas encoding: the compressor is replaced, the upload path is what is under test.
vi.mock("./product-image", async (orig) => ({
  ...(await orig<typeof import("./product-image")>()),
  compressProductImage: vi.fn(async (file: File) => {
    if (!file.type.startsWith("image/")) {
      const { ImageError } = await import("./product-image");
      throw new ImageError("type");
    }
    return new Blob(["webp"], { type: "image/webp" });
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
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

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
    await user.upload(
      await screen.findByLabelText("Photo"),
      new File(["x"], "pot.jpg", { type: "image/jpeg" }),
    );
    await user.type(screen.getByLabelText(/What the photo shows/), "A blue pot");
    await user.click(screen.getByRole("button", { name: "Add photo" }));
    await waitFor(() => expect(calls("seller_add_product_image")).toHaveLength(1));
    expect(supabaseMock.storage.from).toHaveBeenCalledWith("product-media");
    const path = String(upload.mock.calls[0]![0]);
    expect(path).toMatch(new RegExp(`^sellers/${SELLER}/products/[0-9a-f-]{36}\\.webp$`));
    expect(upload.mock.calls[0]![2]).toMatchObject({ contentType: "image/webp", upsert: false });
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
    await user.upload(
      await screen.findByLabelText("Photo"),
      new File(["x"], "a.pdf", { type: "application/pdf" }),
    );
    await user.click(screen.getByRole("button", { name: "Add photo" }));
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
    await waitFor(() => expect(calls("seller_remove_product_image")).toHaveLength(1));
    expect(calls("seller_remove_product_image")[0]![1]).toMatchObject({ p_media_id: "m-0" });
    expect(await screen.findByText("No photos yet. Add at least one clear photo.")).toBeTruthy();
  });

  it("hides upload and remove while the product is in review", async () => {
    serve({
      seller_get_product: () =>
        product({ status: "in_review", can_edit: false, images: [image(0)], missing: [] }),
    });
    renderApp(`/products/${PID}`);
    await screen.findByText("Main photo");
    expect(screen.queryByRole("button", { name: "Add photo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove 1" })).toBeNull();
  });

  it("stops offering uploads at 8 photos", async () => {
    serve({
      seller_get_product: () => product({ images: Array.from({ length: 8 }, (_, i) => image(i)) }),
    });
    renderApp(`/products/${PID}`);
    expect(await screen.findByText("You have added the maximum of 8 photos.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add photo" })).toBeNull();
  });
});
