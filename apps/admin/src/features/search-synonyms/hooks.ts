import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  deleteSynonym,
  explainQuery,
  fetchHistory,
  fetchSynonyms,
  previewSynonym,
  restoreSynonym,
  saveSynonym,
  setReviewed,
} from "./api";
import type { Cursor, LocaleFilter, ReviewFilter } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "invalid_input"].includes(err.message) && count < 1;

export const useSynonyms = (f: { query: string; locale: LocaleFilter; review: ReviewFilter }) =>
  useInfiniteQuery({
    queryKey: ["admin-synonyms", f.query, f.locale, f.review],
    queryFn: ({ pageParam }) => fetchSynonyms({ ...f, after: pageParam }),
    initialPageParam: null as Cursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });

export const useSynonymHistory = (enabled: boolean) =>
  useInfiniteQuery({
    queryKey: ["admin-synonym-history"],
    queryFn: ({ pageParam }) => fetchHistory(pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.next_after,
    enabled,
    retry: noRetry,
  });

function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-synonyms"] }),
      qc.invalidateQueries({ queryKey: ["admin-synonym-history"] }),
    ]);
}

export function useSaveSynonym() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: saveSynonym, onSuccess: invalidate });
}
export function useDeleteSynonym() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: deleteSynonym, onSuccess: invalidate });
}
export function useRestoreSynonym() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: restoreSynonym, onSuccess: invalidate });
}
export function useSetReviewed() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: setReviewed, onSuccess: invalidate });
}
export const usePreviewSynonym = () => useMutation({ mutationFn: previewSynonym });
export const useExplain = () => useMutation({ mutationFn: explainQuery });
