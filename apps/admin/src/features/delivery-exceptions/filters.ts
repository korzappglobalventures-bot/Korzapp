// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as ../orders/filters.
import { EXCEPTION_KINDS, type ExceptionKind } from "./mock";

export const PAGE_SIZE = 10;

export type DeliveryExceptionsSearch = { kind?: ExceptionKind; page?: number };

export function parseDeliveryExceptionsSearch(
  search: Record<string, unknown>,
): DeliveryExceptionsSearch {
  const kind = EXCEPTION_KINDS.find((k) => k === search.kind);
  const page = Number(search.page);
  return {
    ...(kind ? { kind } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

export const offsetForPage = (page: number | undefined) => ((page ?? 1) - 1) * PAGE_SIZE;
