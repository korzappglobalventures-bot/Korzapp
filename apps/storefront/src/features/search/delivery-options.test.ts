import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { parseDeliveryOptions } from "./delivery-options";

describe("parseDeliveryOptions", () => {
  it("keeps the database order and reads fee and free-above", () => {
    const out = parseDeliveryOptions({
      modes: [
        { mode: "SELF", fee_paise: 5000, free_above_paise: 100000 },
        { mode: "PICKUP", fee_paise: 0, free_above_paise: null },
        { mode: "HYPERLOCAL", fee_paise: 7000, free_above_paise: null },
        { mode: "COURIER", fee_paise: 9900, free_above_paise: null },
      ],
    });
    expect(out.map((o) => o.mode)).toEqual(["SELF", "PICKUP", "HYPERLOCAL", "COURIER"]);
    expect(out[0]).toEqual({ mode: "SELF", feePaise: 5000, freeAbovePaise: 100000 });
    expect(out[1]).toEqual({ mode: "PICKUP", feePaise: 0, freeAbovePaise: null });
  });
  it("drops an unknown mode and a malformed fee, never guessing", () => {
    expect(
      parseDeliveryOptions({
        modes: [
          { mode: "DRONE", fee_paise: 1 },
          { mode: "SELF", fee_paise: "5000" },
          { mode: "SELF", fee_paise: -1 },
          { mode: "PICKUP", fee_paise: 0 },
        ],
      }),
    ).toEqual([{ mode: "PICKUP", feePaise: 0, freeAbovePaise: null }]);
  });
  it.each([null, undefined, 5, "x", {}, { modes: "x" }, { modes: null }])(
    "gives nothing for %s",
    (v) => {
      expect(parseDeliveryOptions(v)).toEqual([]);
    },
  );
});
