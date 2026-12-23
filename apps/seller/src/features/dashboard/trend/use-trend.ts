import { useQuery } from "@tanstack/react-query";
import { fetchTrend } from "./api";
import type { Window } from "./model";

/** api.seller_sales_trend (migration 0075), shared by the KPI row, the Sales overview chart and the Orders per day chart so the 7/30/90-day window stays in sync across all three. */
export function useTrend(days: Window) {
  return useQuery({
    queryKey: ["seller-trend", days],
    queryFn: () => fetchTrend(days),
    staleTime: 60_000,
    retry: (count, err) => /fetch|network|timeout/i.test(err.message) && count < 1,
  });
}
