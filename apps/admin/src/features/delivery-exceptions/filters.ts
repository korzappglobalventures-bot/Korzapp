// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as ../grievances/filters.
// The page has three tabs (wave 1 operations-5): the exceptions queue (default, left out of the URL), courier
// delivery and rider delivery. The exceptions list is keyset-paged by the server
// (api.admin_delivery_exceptions_queue), so only its kind is kept in the URL.
import { EXCEPTION_KINDS, type ExceptionKind } from "./schema";

export const DESK_TABS = ["exceptions", "courier", "rider"] as const;
export type DeskTab = (typeof DESK_TABS)[number];

export type DeliveryExceptionsSearch = {
  tab?: Exclude<DeskTab, "exceptions">;
  kind?: ExceptionKind;
};

export function parseDeliveryExceptionsSearch(
  search: Record<string, unknown>,
): DeliveryExceptionsSearch {
  const tab = DESK_TABS.find((x) => x === search.tab && x !== "exceptions") as
    Exclude<DeskTab, "exceptions"> | undefined;
  const kind = EXCEPTION_KINDS.find((k) => k === search.kind);
  // The kind narrows the exceptions table only, so it is dropped on the other tabs.
  return {
    ...(tab ? { tab } : {}),
    ...(!tab && kind ? { kind } : {}),
  };
}
