import { describe, expect, it } from "vitest";
import { isImageFile, logoStoragePath, planLogoSize } from "./logo";

describe("planLogoSize", () => {
  it("caps the longest side and keeps the aspect ratio", () => {
    expect(planLogoSize(4000, 2000)).toEqual({ width: 1280, height: 640 });
    expect(planLogoSize(1000, 3000)).toEqual({ width: 427, height: 1280 });
  });
  it("never upscales and never returns 0", () => {
    expect(planLogoSize(300, 200)).toEqual({ width: 300, height: 200 });
    expect(planLogoSize(5000, 1).height).toBe(1);
  });
});

describe("logo helpers", () => {
  it("builds the path shape the server accepts", () => {
    const id = "b4300000-0000-7000-8000-0000000000a1";
    const uuid = "c4300000-0000-7000-8000-0000000000b2";
    expect(logoStoragePath(id, uuid)).toMatch(
      /^sellers\/[0-9a-f-]{36}\/logo\/[0-9a-f-]{36}\.webp$/,
    );
  });
  it("accepts images only", () => {
    expect(isImageFile(new File(["x"], "a.png", { type: "image/png" }))).toBe(true);
    expect(isImageFile(new File(["x"], "a.pdf", { type: "application/pdf" }))).toBe(false);
  });
});
