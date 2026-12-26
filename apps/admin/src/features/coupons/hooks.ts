import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  deleteDraft,
  fetchAbuseSignals,
  duplicateCoupon,
  fetchCoupon,
  fetchCoupons,
  fetchRedemptions,
  holdsPermission,
  moveCoupon,
  saveCoupon,
  type Transition,
} from "./api";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "invalid_input"].includes(err.message) && count < 1;

export const useCoupons = (state: string, search: string) =>
  useQuery({
    queryKey: ["admin-coupons", state, search],
    queryFn: () => fetchCoupons(state, search),
    retry: noRetry,
  });

export const useCoupon = (id: string | null) =>
  useQuery({
    queryKey: ["admin-coupon", id],
    queryFn: () => fetchCoupon(id!),
    enabled: id !== null,
    retry: noRetry,
  });

export const useRedemptions = (id: string | null) =>
  useQuery({
    queryKey: ["admin-coupon-redemptions", id],
    queryFn: () => fetchRedemptions(id!),
    enabled: id !== null,
    retry: noRetry,
  });

export const useCan = (key: string) =>
  useQuery({
    queryKey: ["admin-coupon-can", key],
    queryFn: () => holdsPermission(key),
    staleTime: 60_000,
  });

function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-coupons"] }),
      qc.invalidateQueries({ queryKey: ["admin-coupon"] }),
      qc.invalidateQueries({ queryKey: ["admin-coupon-redemptions"] }),
    ]);
}

export function useSaveCoupon() {
  const inv = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: (v: {
      id: string | null;
      version: number | null;
      input: Record<string, unknown>;
    }) => saveCoupon(v.id, v.version, v.input),
    onSuccess: () => {
      done("coupons.saved");
      return inv();
    },
  });
}

const COUPON_MOVED = {
  activate: "coupons.started",
  approve: "coupons.approved",
  reject: "coupons.rejected",
  pause: "coupons.paused",
  resume: "coupons.resumed",
  end: "coupons.ended",
} as const;

export function useMoveCoupon() {
  const inv = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: (v: { kind: Transition; id: string; version: number; reason: string }) =>
      moveCoupon(v.kind, v.id, v.version, v.reason),
    onSuccess: (_d, v) => {
      done(COUPON_MOVED[v.kind]);
      return inv();
    },
    // a stale version means someone else changed it: show the fresh state either way
    onError: inv,
  });
}

export function useDuplicateCoupon() {
  const inv = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: (v: { id: string; code: string }) => duplicateCoupon(v.id, v.code),
    onSuccess: () => {
      done("coupons.duplicated");
      return inv();
    },
  });
}

export function useDeleteDraft() {
  const inv = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: (v: { id: string; version: number }) => deleteDraft(v.id, v.version),
    onSuccess: () => {
      done("coupons.deleted");
      return inv();
    },
    onError: inv,
  });
}

export const useAbuseSignals = (enabled: boolean) =>
  useQuery({
    queryKey: ["admin-coupon-signals"],
    queryFn: fetchAbuseSignals,
    enabled,
    retry: noRetry,
    staleTime: 30_000,
  });
