import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createApplication, fetchApplication } from "./api";
import type { Application } from "./schema";

const KEY = ["seller-application"] as const;

export function useApplication() {
  return useQuery({
    queryKey: KEY,
    queryFn: fetchApplication,
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
}

/** No optimistic update: the cache changes only after the server confirmed the application exists. */
export function useCreateApplication() {
  const qc = useQueryClient();
  return useMutation<Application, Error, Parameters<typeof createApplication>[0]>({
    mutationFn: createApplication,
    onSuccess: (application) => qc.setQueryData(KEY, application),
  });
}
