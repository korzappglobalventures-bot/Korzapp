import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteCoupon,
  duplicateCoupon,
  fetchCoupon,
  fetchCoupons,
  fetchRedemptions,
  moveCoupon,
  saveCoupon,
  stopCoupon,
} from "./api";

const KEY = ["seller-coupons"] as const;

/** Disabled for a delivery-agent-only person (no call at all). */
export function useCoupons(enabled: boolean) {
  return useQuery({
    queryKey: KEY,
    queryFn: fetchCoupons,
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useCoupon(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, id],
    queryFn: () => fetchCoupon(id),
    enabled,
    retry: false,
  });
}

export function useRedemptions(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, id, "redemptions"],
    queryFn: () => fetchRedemptions(id),
    enabled,
    retry: false,
  });
}

/** No optimistic update: a change is shown only after the server confirmed it. Any outcome refreshes (a version conflict means someone changed it). */
function useRefreshing<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation<R, Error, A>({
    mutationFn: fn,
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export const useSaveCoupon = () => useRefreshing(saveCoupon);
export const useMoveCoupon = () => useRefreshing(moveCoupon);
export const useStopCoupon = () => useRefreshing(stopCoupon);
export const useDuplicateCoupon = () => useRefreshing(duplicateCoupon);
export const useDeleteCoupon = () => useRefreshing(deleteCoupon);
