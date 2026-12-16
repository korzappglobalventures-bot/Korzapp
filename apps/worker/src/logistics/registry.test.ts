import { describe, expect, it } from "vitest";
import { buildHyperlocalRegistry } from "./registry.js";
import { ProviderNotConfigured } from "./adapters/provider.js";

describe("hyperlocal registry", () => {
  it("registers the mock with a dev default outside production, and the two stubs always", () => {
    const r = buildHyperlocalRegistry({ NODE_ENV: "development" });
    expect([...r.keys()].sort()).toEqual(["mock", "porter", "shadowfax"]);
  });
  it("has no mock in production, and refuses a mock secret there", () => {
    expect(buildHyperlocalRegistry({ NODE_ENV: "production" }).has("mock")).toBe(false);
    expect(() =>
      buildHyperlocalRegistry({
        NODE_ENV: "production",
        MOCK_HYPERLOCAL_WEBHOOK_SECRET: "b".repeat(20),
      }),
    ).toThrow(/must not run in production/);
  });
  it("the Porter and Shadowfax stubs call nothing: every method throws not-configured and no webhook verifies", async () => {
    const r = buildHyperlocalRegistry({ NODE_ENV: "development" });
    for (const name of ["porter", "shadowfax"]) {
      const p = r.get(name)!;
      await expect(
        p.quote({
          pickupPincode: "302001",
          dropPincode: "302002",
          vehicle: "two_wheeler",
          weightBand: "w0",
        }),
      ).rejects.toBeInstanceOf(ProviderNotConfigured);
      await expect(p.cancel("x")).rejects.toBeInstanceOf(ProviderNotConfigured);
      expect(p.verifyWebhook("{}", { "x-signature": "a".repeat(64) })).toBe(false);
    }
    expect(r.get("porter")!.capabilities.minTrackIntervalSeconds).toBe(60);
  });
});
