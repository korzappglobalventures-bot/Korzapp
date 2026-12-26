import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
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
function useRefreshing<A, R>(fn: (a: A) => Promise<R>, doneKey: string | ((a: A) => string)) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<R, Error, A>({
    mutationFn: fn,
    onSuccess: (_r, a) => done(typeof doneKey === "function" ? doneKey(a) : doneKey),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export const useSaveCoupon = () => useRefreshing(saveCoupon, "coupons.saved");
export const useMoveCoupon = () =>
  useRefreshing(moveCoupon, (a) =>
    a.action === "submit"
      ? "coupons.submitted"
      : a.action === "withdraw"
        ? "coupons.withdrawn"
        : "coupons.resumed",
  );
export const useStopCoupon = () =>
  useRefreshing(stopCoupon, (a) => (a.action === "pause" ? "coupons.paused" : "coupons.ended"));
export const useDuplicateCoupon = () => useRefreshing(duplicateCoupon, "coupons.duplicated");
export const useDeleteCoupon = () => useRefreshing(deleteCoupon, "coupons.deleted");
