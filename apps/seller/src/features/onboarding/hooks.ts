import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createApplication,
  fetchApplication,
  recordConsent,
  submitApplication,
  updateApplication,
  uploadDocument,
} from "./api";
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

/** Every write answers with the whole application; the cache is replaced only after the server confirmed. */
function useWrite<A>(fn: (args: A) => Promise<Application>) {
  const qc = useQueryClient();
  return useMutation<Application, Error, A>({
    mutationFn: fn,
    onSuccess: (application) => qc.setQueryData(KEY, application),
    // A stale version or a status change means our copy is old: reload it.
    onError: (e) => {
      if (e.message === "stale_version" || e.message === "not_editable")
        void qc.invalidateQueries({ queryKey: KEY });
    },
  });
}

export const useUpdateApplication = () => useWrite(updateApplication);
export const useRecordConsent = () => useWrite(recordConsent);
export const useSubmitApplication = () => useWrite(submitApplication);
export const useUploadDocument = () => useWrite(uploadDocument);
