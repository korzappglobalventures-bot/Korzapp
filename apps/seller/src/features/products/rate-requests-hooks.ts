import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { fetchRateRequests, requestRateChange, withdrawRateRequest } from "./rate-requests-api";

export const RATE_REQUESTS_KEY = ["rate-requests"] as const;

/** The shop's commission rate requests. Disabled for a delivery-agent-only person (no call at all). */
export function useRateRequests(enabled: boolean) {
  return useQuery({
    queryKey: RATE_REQUESTS_KEY,
    queryFn: fetchRateRequests,
    enabled,
    retry: false,
    staleTime: 30_000,
  });
}

export function useRequestRateChange() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: requestRateChange,
    onSuccess: () => {
      done("rates.requested");
      void qc.invalidateQueries({ queryKey: RATE_REQUESTS_KEY });
    },
  });
}

export function useWithdrawRateRequest() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: withdrawRateRequest,
    onSuccess: () => done("rates.withdrawn"),
    // A withdraw can fail because the request was decided meanwhile: refresh either way.
    onSettled: () => void qc.invalidateQueries({ queryKey: RATE_REQUESTS_KEY }),
  });
}
