// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as ../grievances/filters.
// The list is keyset-paged by the server (api.admin_delivery_exceptions_queue), so only the kind is kept
// in the URL.
import { EXCEPTION_KINDS, type ExceptionKind } from "./schema";

export type DeliveryExceptionsSearch = { kind?: ExceptionKind };

export function parseDeliveryExceptionsSearch(
  search: Record<string, unknown>,
): DeliveryExceptionsSearch {
  const kind = EXCEPTION_KINDS.find((k) => k === search.kind);
  return kind ? { kind } : {};
}
