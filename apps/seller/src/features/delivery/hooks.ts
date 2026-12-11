import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchDeliverySettings, saveDeliverySettings } from "./api";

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
