import { beforeEach, describe, expect, it, vi } from "vitest";

const readPincode = vi.fn();
const getCardDelivery = vi.fn();
vi.mock("./pincode-server", () => ({ readPincode: () => readPincode() }));
vi.mock("./card-delivery", () => ({
  getCardDelivery: (...a: unknown[]) => getCardDelivery(...a),
}));

import { loadDeliveryLabels } from "./delivery-actions";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  readPincode.mockReset();
  getCardDelivery.mockReset();
});

describe("loadDeliveryLabels", () => {
  it("answers nothing, and reads nothing, for a bad locale, a non-list or no valid ids", async () => {
    expect(await loadDeliveryLabels("fr", [A])).toEqual({});
    expect(await loadDeliveryLabels("en", "x")).toEqual({});
    expect(
      await loadDeliveryLabels("en", ["nope", 5, null, "11111111-1111-4111-8111-11111111111"]),
    ).toEqual({});
    expect(readPincode).not.toHaveBeenCalled();
    expect(getCardDelivery).not.toHaveBeenCalled();
  });

  it("answers nothing without a pincode and does not ask the database", async () => {
    readPincode.mockResolvedValue(null);
    expect(await loadDeliveryLabels("en", [A])).toEqual({});
    expect(getCardDelivery).not.toHaveBeenCalled();
  });

  it("returns ready words and tone per seller, deduplicated, in the visitor's language", async () => {
    readPincode.mockResolvedValue({ pincode: "560001", source: "chosen" });
    getCardDelivery.mockResolvedValue(
      new Map([
        [A, "delivers"],
        [B, "not_available"],
      ]),
    );
    const out = await loadDeliveryLabels("en", [A, B, A, "junk"]);
    expect(getCardDelivery).toHaveBeenCalledWith("560001", [A, B]);
    expect(out[A]).toEqual({ label: "Delivers to 560001", tone: "ok" });
    expect(out[B]?.label).toBe("Not available at 560001");
    expect(out[B]?.tone).toBe("warn");
    const hi = await loadDeliveryLabels("hi", [A]);
    expect(hi[A]?.label).toContain("560001");
  });

  it("never asks for more than 100 sellers at once", async () => {
    readPincode.mockResolvedValue({ pincode: "560001", source: "address" });
    getCardDelivery.mockResolvedValue(new Map());
    const ids = Array.from(
      { length: 130 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    await loadDeliveryLabels("en", ids);
    expect(getCardDelivery.mock.calls[0]?.[1]).toHaveLength(100);
  });
});
