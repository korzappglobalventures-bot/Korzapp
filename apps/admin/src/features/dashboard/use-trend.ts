import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { fetchTrend } from "./trend/api";
import type { Window } from "./trend/model";
import type { Trend } from "./trend/schema";
import { previousTotals, subtractStatus, type Totals } from "./model";

/** The server reads at most 90 days (migration 0075), so a comparison needs twice the window to fit in it. */
const MAX_DAYS = 90;

const retry = (count: number, err: Error) =>
  /fetch|network|timeout/i.test(err.message) && count < 1;

export interface DashboardTrend {
  state: "off" | "loading" | "error" | "forbidden" | "ready";
  current: Trend | null;
  /** The window just before this one; null when it cannot be known (90 days, or that read failed). */
  previous: Totals | null;
  previousStatus: Record<string, number> | null;
  refetch: () => void;
}

/**
 * The current window, plus a window twice as long when it fits in 90 days: the earlier half is the difference. The
 * comparison is a bonus, so when it fails the page still shows the current numbers ("unavailable" on each tile).
 */
export function useDashboardTrend(days: Window, enabled: boolean): DashboardTrend {
  const current = useQuery({
    enabled,
    queryKey: ["admin-trend", days],
    queryFn: () => fetchTrend(days),
    staleTime: 60_000,
    retry,
  });
  const doubled = useQuery({
    enabled: enabled && days * 2 <= MAX_DAYS,
    queryKey: ["admin-trend", days * 2],
    queryFn: () => fetchTrend(days * 2),
    staleTime: 60_000,
    retry,
  });

  const data = current.data ?? null;
  const twice = doubled.data ?? null;
  const previous = useMemo(() => (data ? previousTotals(data, twice) : null), [data, twice]);
  const previousStatus = useMemo(
    () => (data && twice ? subtractStatus(twice.status, data.status) : null),
    [data, twice],
  );

  const state: DashboardTrend["state"] = !enabled
    ? "off"
    : current.isPending
      ? "loading"
      : current.isError
        ? current.error.message === "forbidden"
          ? "forbidden"
          : "error"
        : "ready";

  return {
    state,
    current: data,
    previous,
    previousStatus,
    refetch: () => {
      void current.refetch();
      if (days * 2 <= MAX_DAYS) void doubled.refetch();
    },
  };
}
