import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { imageSources, imageSrcSet, imageUrl } from "./image-url";

const BASE = "https://proj.supabase.test/storage/v1/object/public";
const DIR = "sellers/5e580000-0000-7000-8000-000000000001/products";
const UUID = "0a0a0a0a-0000-4000-8000-000000000001";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "anon-key-for-tests");
});
afterEach(() => vi.unstubAllEnvs());

describe("imageSrcSet", () => {
  it("lists the variants and the original with their widths", () => {
    const path = `product-media/${DIR}/${UUID}_640-1280-1450.webp`;
    expect(imageSrcSet(path)).toBe(
      `${BASE}/product-media/${DIR}/${UUID}-640.webp 640w, ${BASE}/product-media/${DIR}/${UUID}-1280.webp 1280w, ${BASE}/${path} 1450w`,
    );
  });
  it("works with one variant", () => {
    const path = `product-media/${DIR}/${UUID}_640-1000.webp`;
    expect(imageSrcSet(path)).toBe(
      `${BASE}/product-media/${DIR}/${UUID}-640.webp 640w, ${BASE}/${path} 1000w`,
    );
  });
  it("is null for an old photo, a demo image, a banner, a path with no widths or nothing", () => {
    expect(imageSrcSet(`product-media/${DIR}/${UUID}.webp`)).toBeNull();
    expect(imageSrcSet("/demo/pot.jpg")).toBeNull();
    expect(imageSrcSet("cms-banners/banners/x.webp")).toBeNull();
    expect(imageSrcSet(`product-media/${DIR}/${UUID}_640.webp`)).toBeNull();
    expect(imageSrcSet(null)).toBeNull();
  });
});

describe("imageSources", () => {
  it("an old photo has only the url, exactly as before", () => {
    const path = `product-media/${DIR}/${UUID}.webp`;
    expect(imageSources(path)).toEqual({ url: imageUrl(path) });
  });
  it("a photo with variants has the original as the fallback url plus the srcset", () => {
    const path = `product-media/${DIR}/${UUID}_640-1280-1450.webp`;
    const got = imageSources(path);
    expect(got?.url).toBe(`${BASE}/${path}`);
    expect(got?.srcSet).toContain("640w");
  });
  it("is null when there is nothing to show", () => expect(imageSources(undefined)).toBeNull());

  it("a banner with variants lists them, and an old banner has none", () => {
    const uuid = "11111111-1111-4111-8111-111111111111";
    const withVariants = imageSources(`cms-banners/banners/${uuid}_640-1280-1600.webp`);
    expect(withVariants?.srcSet).toBe(
      `${BASE}/cms-banners/banners/${uuid}-640.webp 640w, ${BASE}/cms-banners/banners/${uuid}-1280.webp 1280w, ${BASE}/cms-banners/banners/${uuid}_640-1280-1600.webp 1600w`,
    );
    expect(imageSources(`cms-banners/banners/${uuid}.webp`)).toEqual({
      url: `${BASE}/cms-banners/banners/${uuid}.webp`,
    });
  });
});
