import { describe, expect, it } from "vitest";
import { catalogues } from "@korza/i18n";
import { createTranslator } from "next-intl";
import { deliveryFor, DELIVERY_STATES, isDeliveryState } from "./delivery-state";
import type { SearchT } from "./search-t";

const tFor = (locale: "en" | "hi") =>
  createTranslator({
    locale,
    messages: { search: catalogues[locale].search },
    namespace: "search",
  }) as unknown as SearchT;

describe("deliveryFor", () => {
  it("says plain words for every state, with the pincode where it matters", () => {
    const t = tFor("en");
    expect(deliveryFor(t, "delivers", "560001")).toEqual({
      label: "Delivers to 560001",
      tone: "ok",
    });
    expect(deliveryFor(t, "not_available", "560001")).toEqual({
      label: "Not available at 560001",
      tone: "warn",
    });
    expect(deliveryFor(t, "pickup_only", "560001")?.tone).toBe("muted");
    expect(deliveryFor(t, "rider_possible", "560001")).toEqual({
      label: "A rider may deliver to 560001. Confirm at checkout.",
      tone: "muted",
    });
    expect(deliveryFor(t, "area_unlisted", "560001")?.label).toBe(
      "Seller has not set delivery areas",
    );
  });

  it("has a different Hindi sentence for every state", () => {
    const en = tFor("en");
    const hi = tFor("hi");
    for (const s of DELIVERY_STATES) {
      const h = deliveryFor(hi, s, "560001")?.label;
      expect(h).toBeTruthy();
      expect(h).not.toBe(deliveryFor(en, s, "560001")?.label);
    }
  });

  it("gives no label for a state it does not know (never a wrong one)", () => {
    expect(deliveryFor(tFor("en"), "mystery", "560001")).toBeNull();
    expect(deliveryFor(tFor("en"), undefined, "560001")).toBeNull();
    expect(isDeliveryState("delivers")).toBe(true);
    expect(isDeliveryState("DELIVERS")).toBe(false);
  });
});
