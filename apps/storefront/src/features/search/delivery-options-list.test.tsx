import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeliveryOptionsList } from "./delivery-options-list";

describe("DeliveryOptionsList", () => {
  const offers = [
    { mode: "SELF", feePaise: 5000, freeAbovePaise: 100000 },
    { mode: "PICKUP", feePaise: 0, freeAbovePaise: null },
    { mode: "HYPERLOCAL", feePaise: 7000, freeAbovePaise: null },
    { mode: "COURIER", feePaise: 9900, freeAbovePaise: null },
  ] as const;
  it("lists every mode with its fee, the free-above line only for the shop's own delivery", () => {
    const out = renderToStaticMarkup(
      <DeliveryOptionsList locale="en" pincode="302001" offers={[...offers]} />,
    );
    expect(out).toContain("Ways to get it at 302001");
    for (const label of [
      "Delivery by the shop",
      "Pick up from the shop",
      "Delivery by a rider",
      "Delivery by courier",
    ])
      expect(out).toContain(label);
    expect(out).toContain("Free");
    expect(out.match(/free on orders of/g)).toHaveLength(1);
    expect(out).toContain("Checkout shows the final fee");
  });
  it("makes no promise about a date or a time", () => {
    const out = renderToStaticMarkup(
      <DeliveryOptionsList locale="en" pincode="302001" offers={[...offers]} />,
    );
    expect(out).not.toMatch(/arrive|by tomorrow|within|minutes|days/i);
  });
  it("renders nothing for an empty list and speaks Hindi in hi", () => {
    expect(
      renderToStaticMarkup(<DeliveryOptionsList locale="en" pincode="302001" offers={[]} />),
    ).toBe("");
    expect(
      renderToStaticMarkup(
        <DeliveryOptionsList locale="hi" pincode="302001" offers={[...offers]} />,
      ),
    ).toContain("राइडर से डिलीवरी");
  });
});
