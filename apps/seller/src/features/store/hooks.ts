import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchStore, saveStore, StoreApiError } from "./api";
import type { StoreProfile } from "./schema";

const KEY = ["seller-store"] as const;

export function useStore() {
  return useQuery({
    queryKey: KEY,
    queryFn: fetchStore,
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
}

/** No optimistic update: the cache changes only after the server confirmed the save. */
export function useSaveStore() {
  const qc = useQueryClient();
  return useMutation<StoreProfile, Error, Parameters<typeof saveStore>[0]>({
    mutationFn: saveStore,
    onSuccess: (store) => qc.setQueryData(KEY, store),
    // a stale or refused save means the screen is out of date
    onError: (error) => {
      if (error instanceof StoreApiError && error.message === "stale_version") {
        void qc.invalidateQueries({ queryKey: KEY });
      }
    },
  });
}

export function reloadStore(qc: ReturnType<typeof useQueryClient>) {
  return qc.invalidateQueries({ queryKey: KEY });
}
