import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  cancelRequest,
  changeAccess,
  decideRequest,
  fetchRequests,
  fetchRoles,
  fetchStaff,
  fetchStaffDetail,
  requestGrant,
} from "./api";
import type { RequestCursor, StaffCursor } from "./schema";

const noRetryOn = ["forbidden", "not_found"];
const retry = (count: number, err: Error) => !noRetryOn.includes(err.message) && count < 1;

export const useStaff = () =>
  useInfiniteQuery({
    queryKey: ["admin-staff"],
    queryFn: ({ pageParam }) => fetchStaff(pageParam),
    initialPageParam: null as StaffCursor | null,
    getNextPageParam: (last) => last.next,
    retry,
  });

export const useStaffDetail = (userId: string | null) =>
  useQuery({
    queryKey: ["admin-staff-detail", userId],
    queryFn: () => fetchStaffDetail(userId as string),
    enabled: userId !== null,
    retry,
  });

export const useRoles = () =>
  useQuery({ queryKey: ["admin-staff-roles"], queryFn: fetchRoles, retry });

export const useRequests = (status: "open" | "closed") =>
  useInfiniteQuery({
    queryKey: ["admin-staff-requests", status],
    queryFn: ({ pageParam }) => fetchRequests(status, pageParam),
    initialPageParam: null as RequestCursor | null,
    getNextPageParam: (last) => last.next,
    retry,
  });

/** A write refreshes the people, the requests and the open detail from the server (a stale or already-decided request reloads itself). */
function useRefreshAfter() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["admin-staff"] });
    void qc.invalidateQueries({ queryKey: ["admin-staff-detail"] });
    void qc.invalidateQueries({ queryKey: ["admin-staff-requests"] });
  };
}

export function useRequestGrant() {
  const refresh = useRefreshAfter();
  const done = useDoneToast();
  return useMutation({
    mutationFn: requestGrant,
    onSuccess: (r) => {
      // "not found" is an answer, not an error: no request was made, so no success toast
      if (!r.found) return;
      done("adminUsers.grantRequested");
      refresh();
    },
  });
}
export function useDecideRequest() {
  const refresh = useRefreshAfter();
  const done = useDoneToast();
  return useMutation({
    mutationFn: decideRequest,
    onSuccess: (_d, vars) => {
      done(
        vars.decision === "approve" ? "adminUsers.requestApproved" : "adminUsers.requestRejected",
      );
      refresh();
    },
    onError: refresh,
  });
}
export function useCancelRequest() {
  const refresh = useRefreshAfter();
  const done = useDoneToast();
  return useMutation({
    mutationFn: cancelRequest,
    onSuccess: () => {
      done("adminUsers.requestCancelled");
      refresh();
    },
    onError: refresh,
  });
}
export function useChangeAccess() {
  const refresh = useRefreshAfter();
  const done = useDoneToast();
  return useMutation({
    mutationFn: changeAccess,
    onSuccess: (_d, vars) => {
      done(
        vars.kind === "suspend"
          ? "adminUsers.accessSuspended"
          : vars.kind === "restore"
            ? "adminUsers.accessRestored"
            : "adminUsers.accessRemoved",
      );
      refresh();
    },
    onError: refresh,
  });
}
