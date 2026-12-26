import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  decide,
  fetchHistory,
  fetchKeys,
  fetchList,
  fetchProposals,
  propose,
  withdraw,
} from "./api";
import type { RowStatus } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "invalid_input"].includes(err.message) && count < 1;

export const useConfigKeys = () =>
  useQuery({
    queryKey: ["admin-config-keys"],
    queryFn: fetchKeys,
    retry: noRetry,
    staleTime: 5 * 60_000,
  });

export const useConfigList = (search: string, status: RowStatus | null) =>
  useInfiniteQuery({
    queryKey: ["admin-config-list", search, status],
    queryFn: ({ pageParam }) => fetchList({ search, status, after: pageParam }),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });

export const useConfigProposals = (state: "pending" | "decided") =>
  useQuery({
    queryKey: ["admin-config-proposals", state],
    queryFn: () => fetchProposals(state),
    retry: noRetry,
  });

export const useConfigHistory = (key: string, enabled: boolean) =>
  useQuery({
    queryKey: ["admin-config-history", key],
    queryFn: () => fetchHistory(key),
    enabled,
    retry: noRetry,
  });

function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-config-list"] }),
      qc.invalidateQueries({ queryKey: ["admin-config-proposals"] }),
      qc.invalidateQueries({ queryKey: ["admin-config-history"] }),
    ]);
}

export function usePropose() {
  const invalidate = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: propose,
    onSuccess: () => {
      done("config.proposed");
      return invalidate();
    },
  });
}
export function useDecide() {
  const invalidate = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: decide,
    onSuccess: (_d, vars) => {
      done(vars.approve ? "config.approved" : "config.rejected");
      return invalidate();
    },
  });
}
export function useWithdraw() {
  const invalidate = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: withdraw,
    onSuccess: () => {
      done("config.withdrawn");
      return invalidate();
    },
  });
}
