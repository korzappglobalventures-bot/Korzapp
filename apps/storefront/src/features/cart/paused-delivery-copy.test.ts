import { getMessages } from "@korza/i18n";
import { describe, expect, it } from "vitest";

type Msgs = { wave3Storefront: { cartWarnings: { deliveryPaused: string } } };
const get = (l: "en" | "hi") => getMessages(l, ["wave3Storefront"]) as unknown as Msgs;

describe("paused home delivery wording in the cart (owner decision 2)", () => {
  it("says it in plain words in English", () => {
    expect(get("en").wave3Storefront.cartWarnings.deliveryPaused).toBe(
      "{shop} has paused home delivery for now. Remove its items or choose pickup.",
    );
  });
  it("has a Hindi sentence with the same {shop} slot", () => {
    const hi = get("hi").wave3Storefront.cartWarnings.deliveryPaused;
    expect(hi).toContain("{shop}");
    expect(hi).not.toBe(get("en").wave3Storefront.cartWarnings.deliveryPaused);
    expect(hi).not.toContain("बाद में आ सकते हैं");
  });
});
