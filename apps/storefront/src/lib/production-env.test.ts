import { describe, expect, it } from "vitest";
import { assertProductionEnv, productionEnvProblems } from "./production-env";

const good = {
  VERCEL_ENV: "production",
  SITE_URL: "https://www.example.test",
  SELLER_APP_URL: "https://seller.example.test",
};

describe("productionEnvProblems", () => {
  it("accepts real addresses in production", () => {
    expect(productionEnvProblems(good)).toEqual([]);
  });

  it("names every missing or blank variable, never a value", () => {
    expect(productionEnvProblems({ VERCEL_ENV: "production", SITE_URL: "  " })).toEqual([
      "SITE_URL is not set",
      "SELLER_APP_URL is not set",
    ]);
  });

  it("refuses an address that points at the developer's machine", () => {
    for (const bad of [
      "http://localhost:3100",
      "http://127.0.0.1:5174/",
      "https://localhost",
      "http://[::1]:5174",
    ]) {
      expect(productionEnvProblems({ ...good, SELLER_APP_URL: bad })).toEqual([
        "SELLER_APP_URL points at localhost",
      ]);
    }
  });

  it("does not flag a real host that merely contains the word", () => {
    expect(
      productionEnvProblems({ ...good, SITE_URL: "https://localhost-shop.example.test" }),
    ).toEqual([]);
  });

  it("leaves local builds, CI and previews alone", () => {
    expect(productionEnvProblems({})).toEqual([]);
    expect(productionEnvProblems({ VERCEL_ENV: "preview" })).toEqual([]);
    expect(
      productionEnvProblems({ VERCEL_ENV: "development", SITE_URL: "http://localhost" }),
    ).toEqual([]);
  });
});

describe("assertProductionEnv", () => {
  it("passes silently when nothing is wrong", () => {
    expect(() => assertProductionEnv(good)).not.toThrow();
  });

  it("throws one message that lists the problems and does not echo values", () => {
    expect(() =>
      assertProductionEnv({ VERCEL_ENV: "production", SELLER_APP_URL: "http://localhost:5174" }),
    ).toThrow(/SITE_URL is not set; SELLER_APP_URL points at localhost/);
    try {
      assertProductionEnv({ ...good, SITE_URL: "http://localhost:3100" });
    } catch (e) {
      expect(String(e)).not.toContain("3100");
    }
  });
});
