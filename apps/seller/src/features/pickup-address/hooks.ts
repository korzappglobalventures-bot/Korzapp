import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchPickupAddress, savePickupAddress } from "./api";

const KEY = ["pickup-address"] as const;

export function usePickupAddress({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: KEY,
    enabled,
    queryFn: fetchPickupAddress,
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
}

export function useSavePickupAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: savePickupAddress,
    onSuccess: (address) => {
      qc.setQueryData(KEY, address);
      void qc.invalidateQueries({ queryKey: ["delivery-settings"] });
    },
    onError: (e) => {
      if (e.message === "stale_version") void qc.invalidateQueries({ queryKey: KEY });
    },
  });
}
