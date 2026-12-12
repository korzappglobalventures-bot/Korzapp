import { useMemo } from "react";
import { offsetForPage, PAGE_SIZE } from "./filters";
import { listExceptions, type ExceptionKind } from "./mock";

/** Wraps the mock list behind the same shape a future RPC-backed hook would have, so swapping
 * listExceptions for a real query later is a one-line change here, not a rewrite of the view. */
export function useDeliveryExceptions(kind: ExceptionKind | undefined, page: number | undefined) {
  return useMemo(() => listExceptions(kind, offsetForPage(page), PAGE_SIZE), [kind, page]);
}
