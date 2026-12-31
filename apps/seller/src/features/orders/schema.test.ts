import { describe, expect, it } from "vitest";
import { detailTotalPaise, sellerOrderDetailSchema } from "./schema";

// The exact body api.get_seller_order returned for a real COD order on the dev project.
const SERVER_BODY = {
  items: [
    {
      qty: 1,
      title: "Brass Diya Set of 4",
      variant: { pack: "Set of 4" },
      line_total_paise: 69900,
      unit_price_paise: 69900,
    },
  ],
  status: "confirmed",
  order_no: "KZ-5F9199A4C9",
  placed_at: "2026-12-10T13:02:33.830384+00:00",
  item_count: 1,
  promise_at: null,
  shipment_id: "0a212b5f-25b3-4b0e-bd01-78ca6619383c",
  total_paise: 69900,
  delivery_mode: "SELF",
  payment_method: "cod",
  cod_amount_paise: 69900,
};

describe("sellerOrderDetailSchema", () => {
  it("reads the cancellation fee keys of migration 0298 and defaults them on an older database", () => {
    const old = sellerOrderDetailSchema.parse(SERVER_BODY);
    expect(old.cancel_fee_cash_paise).toBe(0);
    expect(old.cancel_fee_paise).toBeUndefined();
    const withFee = sellerOrderDetailSchema.parse({
      ...SERVER_BODY,
      cancel_fee_cash_paise: 1000,
      cancel_fee_paise: null,
    });
    expect(withFee.cancel_fee_cash_paise).toBe(1000);
    expect(withFee.cancel_fee_paise).toBeNull();
  });

  it("parses the real server body (variant is an object, promise_at is null)", () => {
    const parsed = sellerOrderDetailSchema.parse(SERVER_BODY);
    expect(parsed.items[0]?.variant).toBe("Set of 4");
    expect(detailTotalPaise(parsed)).toBe(69900);
  });

  it("joins several attribute values and accepts a plain string or no variant", () => {
    const line = SERVER_BODY.items[0]!;
    const withVariant = (variant: unknown) =>
      sellerOrderDetailSchema.parse({ ...SERVER_BODY, items: [{ ...line, variant }] }).items[0]
        ?.variant;
    expect(withVariant({ colour: "Blue", size: "M" })).toBe("Blue / M");
    expect(withVariant("Large")).toBe("Large");
    expect(withVariant(null)).toBeUndefined();
    expect(withVariant({})).toBeUndefined();
  });

  it("accepts a delivery agent's body with every price null, and shows no total", () => {
    const line = SERVER_BODY.items[0]!;
    const parsed = sellerOrderDetailSchema.parse({
      ...SERVER_BODY,
      total_paise: null,
      items: [{ ...line, unit_price_paise: null, line_total_paise: null }],
    });
    expect(detailTotalPaise(parsed)).toBeNull();
    expect(parsed.cod_amount_paise).toBe(69900);
  });
});
