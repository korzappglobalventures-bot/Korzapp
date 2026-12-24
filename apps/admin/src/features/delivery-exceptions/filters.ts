// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as ../grievances/filters.
// The page has three tabs (wave 1 operations-5): the exceptions queue (default, left out of the URL), courier
// delivery and rider delivery. The exceptions list is keyset-paged by the server
// (api.admin_delivery_exceptions_queue), so only its kind is kept in the URL.
import { COURIER_STATUSES } from "./courier-api";
import { RETURN_PICKUP_STATUSES, RIDER_STATUSES } from "./rider-api";
import { EXCEPTION_KINDS, type ExceptionKind } from "./schema";

export const DESK_TABS = ["exceptions", "courier", "rider"] as const;
export type DeskTab = (typeof DESK_TABS)[number];

export type DeliveryExceptionsSearch = {
  tab?: Exclude<DeskTab, "exceptions">;
  kind?: ExceptionKind;
  /** Courier tab: the parcel status filter. */
  status?: string;
  /** Rider tab: the booking status filter, and the return pickups table's own status filter. */
  rider?: string;
  pickup?: string;
};

export function parseDeliveryExceptionsSearch(
  search: Record<string, unknown>,
): DeliveryExceptionsSearch {
  const tab = DESK_TABS.find((x) => x === search.tab && x !== "exceptions") as
    Exclude<DeskTab, "exceptions"> | undefined;
  const kind = EXCEPTION_KINDS.find((k) => k === search.kind);
  const pick = (list: readonly string[], v: unknown) =>
    typeof v === "string" && list.includes(v) ? v : undefined;
  const status = tab === "courier" ? pick(COURIER_STATUSES, search.status) : undefined;
  const rider = tab === "rider" ? pick(RIDER_STATUSES, search.rider) : undefined;
  const pickup = tab === "rider" ? pick(RETURN_PICKUP_STATUSES, search.pickup) : undefined;
  // Each filter narrows its own tab only, so it is dropped on the other tabs (wave 2 operations-5: every filter of the
  // page lives in the URL, so back and reload keep it).
  return {
    ...(tab ? { tab } : {}),
    ...(!tab && kind ? { kind } : {}),
    ...(status ? { status } : {}),
    ...(rider ? { rider } : {}),
    ...(pickup ? { pickup } : {}),
  };
}
