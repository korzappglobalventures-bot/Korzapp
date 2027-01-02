import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import * as api from "./api";
import type { GrievanceStatus, QueueCursor, QueueScope } from "./schema";

const retry = (count: number, err: Error) =>
  /fetch|network|timeout/i.test(err.message) && count < 1;

export const useGrievanceQueue = (
  status: GrievanceStatus | null,
  scope: QueueScope,
  { enabled = true }: { enabled?: boolean } = {},
) =>
  useInfiniteQuery({
    enabled,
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

const GRIEVANCE_DONE = {
  acknowledge: "grievances.acknowledged",
  investigate: "grievances.investigating",
  resolve: "grievances.resolved",
  reject: "grievances.rejected",
  escalate: "grievances.escalated",
} as const;

export function useGrievanceAction() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<unknown, Error, api.ActionInput>({
    mutationFn: api.runAction,
    onSuccess: (_d, a) => {
      done(GRIEVANCE_DONE[a.action]);
      return qc.invalidateQueries({ queryKey: ["admin-grievance"] });
    },
    // someone else moved it first: read the grievance again so the next step is chosen from what it is now
    onError: (e) => {
      if (e.message === "stale_version")
        void qc.invalidateQueries({ queryKey: ["admin-grievance"] });
    },
  });
}

/** The picker is a convenience: when the list cannot load, the screen keeps "assign to me" and "unassign". */
export const useGrievanceStaff = () =>
  useQuery({
    queryKey: ["admin-grievance-staff"],
    queryFn: api.fetchStaff,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

export const useCurrentUserId = () =>
  useQuery({ queryKey: ["admin-grievance-me"], queryFn: api.currentUserId, staleTime: Infinity });

export function useGrievanceAssign() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<unknown, Error, { id: string; version: number; assignee: string | null }>({
    mutationFn: (a) => api.assignGrievance(a.id, a.version, a.assignee),
    onSuccess: () => {
      done("grievances.assigned");
      return qc.invalidateQueries({ queryKey: ["admin-grievance"] });
    },
    onError: (e) => {
      if (e.message === "stale_version")
        void qc.invalidateQueries({ queryKey: ["admin-grievance"] });
    },
  });
}
