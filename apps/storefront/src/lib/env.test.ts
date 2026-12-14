import { afterEach, describe, expect, it } from "vitest";
import { sellerAppUrl, sellerOnboardingUrl, supabaseEnv } from "./env";

const original = process.env["SELLER_APP_URL"];
afterEach(() => {
  if (original === undefined) delete process.env["SELLER_APP_URL"];
  else process.env["SELLER_APP_URL"] = original;
});

describe("sellerAppUrl", () => {
  it("defaults to the seller app's dev origin and strips trailing slashes", () => {
    delete process.env["SELLER_APP_URL"];
    expect(sellerAppUrl()).toBe("http://localhost:5174");
    process.env["SELLER_APP_URL"] = "https://seller.example.test//";
    expect(sellerAppUrl()).toBe("https://seller.example.test");
  });

  it("trims whitespace and ignores a blank value", () => {
    process.env["SELLER_APP_URL"] = "  ";
    expect(sellerAppUrl()).toBe("http://localhost:5174");
  });
});

describe("sellerOnboardingUrl", () => {
  it("points at /onboarding on the seller app's origin", () => {
    delete process.env["SELLER_APP_URL"];
    expect(sellerOnboardingUrl()).toBe("http://localhost:5174/onboarding");
    process.env["SELLER_APP_URL"] = "https://seller.example.test";
    expect(sellerOnboardingUrl()).toBe("https://seller.example.test/onboarding");
  });
});

describe("supabaseEnv", () => {
  it("throws naming the missing variable", () => {
    const url = process.env["NEXT_PUBLIC_SUPABASE_URL"];
    const key = process.env["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"];
    delete process.env["NEXT_PUBLIC_SUPABASE_URL"];
    expect(() => supabaseEnv()).toThrow("NEXT_PUBLIC_SUPABASE_URL");
    if (url !== undefined) process.env["NEXT_PUBLIC_SUPABASE_URL"] = url;
    if (key !== undefined) process.env["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"] = key;
  });
});
