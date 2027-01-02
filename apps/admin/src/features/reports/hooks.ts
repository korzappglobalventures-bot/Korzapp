import { useQuery } from "@tanstack/react-query";
import { fetchOrdersReport, fetchServiceReport, fetchSupplyReport } from "./api";
import type { ReportWindow } from "./model";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "invalid_input", "not_authenticated"].includes(err.message) && count < 1;

export function useOrdersReport(window: ReportWindow) {
  return useQuery({
    queryKey: ["admin-report-orders", window],
    queryFn: () => fetchOrdersReport(window),
    retry: noRetry,
    staleTime: 60_000,
  });
}
export function useSupplyReport(
  window: ReportWindow,
  { enabled = true }: { enabled?: boolean } = {},
) {
  return useQuery({
    enabled,
    queryKey: ["admin-report-supply", window],
    queryFn: () => fetchSupplyReport(window),
    retry: noRetry,
    staleTime: 60_000,
  });
}
export function useServiceReport(window: ReportWindow) {
  return useQuery({
    queryKey: ["admin-report-service", window],
    queryFn: () => fetchServiceReport(window),
    retry: noRetry,
    staleTime: 60_000,
  });
}
