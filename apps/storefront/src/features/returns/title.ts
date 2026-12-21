// A product title as the returns RPCs send it. They pass `oms.order_item.title_snapshot` through unchanged, and place_order stores that
// as a jsonb object ({"en": "..."}, sometimes with "hi"), while older rows and other reads give a plain string. Requiring a string made
// every order page with a delivered shipment fail once returns were switched on (DBSCHEMA C-218). Pure, so it is unit tested.
import { ShapeError } from "../../lib/rpc";

/** The title text: a non-empty string as is; from an object the `en`, then the `hi` value. Anything else is a shape error. */
export function snapshotTitle(v: unknown, what = "title"): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    for (const key of ["en", "hi"]) {
      const s = o[key];
      if (typeof s === "string" && s.trim() !== "") return s;
    }
  }
  throw new ShapeError(`unexpected ${what}`);
}
