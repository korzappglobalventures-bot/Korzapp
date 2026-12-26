import { useQuery } from "@tanstack/react-query";
import { fetchPerformance } from "./api";
import type { PerformanceWindow } from "./schema";

export function usePerformance(windowDays: PerformanceWindow) {
  return useQuery({
    queryKey: ["seller-performance", windowDays],
    queryFn: () => fetchPerformance(windowDays),
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
}
