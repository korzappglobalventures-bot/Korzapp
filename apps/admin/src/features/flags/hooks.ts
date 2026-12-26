import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  fetchFlags,
  fetchHistory,
  fetchSellerSwitches,
  searchSellers,
  setFlag,
  setSellerSwitch,
} from "./api";
import type { SellerSwitch } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "invalid_input"].includes(err.message) && count < 1;

export const useFlags = () =>
  useQuery({ queryKey: ["admin-flags"], queryFn: fetchFlags, retry: noRetry });

export const useFlagHistory = (key: string, enabled: boolean) =>
  useQuery({
    queryKey: ["admin-flag-history", key],
    queryFn: () => fetchHistory(key, null),
    enabled,
    retry: noRetry,
  });

export const useSellerSwitches = (sw: SellerSwitch) =>
  useQuery({
    queryKey: ["admin-seller-switches", sw],
    queryFn: () => fetchSellerSwitches(sw),
    retry: noRetry,
  });

export const useSellerSearch = (q: string) =>
  useQuery({
    queryKey: ["admin-flag-seller-search", q],
    queryFn: () => searchSellers(q),
    enabled: q.trim().length >= 2,
    retry: noRetry,
  });

function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-flags"] }),
      qc.invalidateQueries({ queryKey: ["admin-flag-history"] }),
      qc.invalidateQueries({ queryKey: ["admin-seller-switches"] }),
    ]);
}

export function useSetFlag() {
  const invalidate = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: setFlag,
    onSuccess: () => {
      done("flags.flagSet");
      return invalidate();
    },
  });
}

export function useSetSellerSwitch() {
  const invalidate = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: setSellerSwitch,
    onSuccess: () => {
      done("flags.sellerSwitchSet");
      return invalidate();
    },
  });
}
