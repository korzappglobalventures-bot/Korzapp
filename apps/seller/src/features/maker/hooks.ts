import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchMakerStatus, requestMaker } from "./api";
import type { MakerStatus } from "./schema";

const KEY = ["seller-maker"] as const;

export function useMakerStatus() {
  return useQuery({
    queryKey: KEY,
    queryFn: fetchMakerStatus,
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
}

/** No optimistic update: the cache changes only after the server confirmed the request. */
export function useRequestMaker() {
  const qc = useQueryClient();
  return useMutation<MakerStatus, Error, Parameters<typeof requestMaker>[0]>({
    mutationFn: requestMaker,
    onSuccess: (status) => qc.setQueryData(KEY, status),
    onError: (e) => {
      if (e.message === "request_open" || e.message === "not_approved")
        void qc.invalidateQueries({ queryKey: KEY });
    },
  });
}
