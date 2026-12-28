import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import * as api from "./api";
import type { AuditInput, Cursor } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_found", "invalid_input"].includes(err.message) && count < 1;

export const useOverview = () =>
  useQuery({
    queryKey: ["admin-compliance", "overview"],
    queryFn: api.fetchOverview,
    retry: noRetry,
  });

export const useErasures = (status: string | null) =>
  useInfiniteQuery({
    queryKey: ["admin-compliance", "erasures", status],
    queryFn: ({ pageParam }) => api.fetchErasures(status, pageParam),
    initialPageParam: null as Cursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });

/** Every open writes an audit row, so the result is not refetched on focus or remount. */
export const useErasureDetail = (id: string | null) =>
  useQuery({
    queryKey: ["admin-compliance", "erasure-detail", id],
    queryFn: () => api.fetchErasureDetail(id as string),
    enabled: id !== null,
    retry: noRetry,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 60_000,
  });

export const useExports = (status: string | null) =>
  useInfiniteQuery({
    queryKey: ["admin-compliance", "exports", status],
    queryFn: ({ pageParam }) => api.fetchExports(status, pageParam),
    initialPageParam: null as Cursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });

export const useConsentSummary = () =>
  useQuery({
    queryKey: ["admin-compliance", "consent"],
    queryFn: api.fetchConsentSummary,
    retry: noRetry,
  });

export const useAudits = () =>
  useQuery({ queryKey: ["admin-compliance", "audits"], queryFn: api.fetchAudits, retry: noRetry });

export const useCanRecordAudit = () =>
  useQuery({
    queryKey: ["admin-compliance", "can-record"],
    queryFn: () => api.holdsPermission("compliance.audit_manage"),
    staleTime: 60_000,
  });

export function useRecordAudit() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: (input: AuditInput) => api.recordAudit(input),
    onSuccess: () => {
      done("compliance.auditRecorded");
      return qc.invalidateQueries({ queryKey: ["admin-compliance"] });
    },
  });
}
