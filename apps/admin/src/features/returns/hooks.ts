import { useMemo } from "react";

import { listReturns, type ReturnFilter } from "./mock";
import { PAGE_SIZE, offsetForPage } from "./filters";

export function useReturns(filter: ReturnFilter | undefined, page: number | undefined) {
  return useMemo(() => listReturns(filter, offsetForPage(page), PAGE_SIZE), [filter, page]);
}
