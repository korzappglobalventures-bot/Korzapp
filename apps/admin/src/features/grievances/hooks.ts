import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "./api";
import type { GrievanceStatus, QueueCursor, QueueScope } from "./schema";

const retry = (count: number, err: Error) =>
  /fetch|network|timeout/i.test(err.message) && count < 1;

export const useGrievanceQueue = (status: GrievanceStatus | null, scope: QueueScope) =>
  useInfiniteQuery({
    queryKey: ["admin-grievance", "queue", status, scope],
    queryFn: ({ pageParam }) => api.fetchQueue(status, scope, pageParam),
    initialPageParam: null as QueueCursor | null,
    getNextPageParam: (last) => last.next,
    retry,
  });

/**
 * Every fetch of the detail writes an audit row (personal data read), so it is not refetched on window focus
 * or on remount; it is read again only after an action on it.
 */
export const useGrievanceDetail = (id: string) =>
  useQuery({
    queryKey: ["admin-grievance", "detail", id],
    queryFn: () => api.fetchDetail(id),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && retry(count, err),
  });

export function useGrievanceAction() {
  const qc = useQueryClient();
  return useMutation<unknown, Error, api.ActionInput>({
    mutationFn: api.runAction,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-grievance"] }),
    // someone else moved it first: read the grievance again so the next step is chosen from what it is now
    onError: (e) => {
      if (e.message === "stale_version")
        void qc.invalidateQueries({ queryKey: ["admin-grievance"] });
    },
  });
}
