import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { deleteZone, fetchDeliverySettings, saveDeliverySettings, upsertZone } from "./api";

const KEY = ["delivery-settings"] as const;

export function useDeliverySettings() {
  return useQuery({
    queryKey: KEY,
    queryFn: fetchDeliverySettings,
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
}

export function useSaveDeliverySettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: saveDeliverySettings,
    onSuccess: (settings) => qc.setQueryData(KEY, settings),
    onError: (e) => {
      if (e.message === "stale_version") void qc.invalidateQueries({ queryKey: KEY });
    },
  });
}

export function useUpsertZone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: upsertZone,
    onSuccess: (settings) => qc.setQueryData(KEY, settings),
  });
}

export function useDeleteZone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteZone,
    onSuccess: (settings) => qc.setQueryData(KEY, settings),
  });
}
