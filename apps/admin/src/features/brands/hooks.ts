import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  deleteBrand,
  fetchBrandDetail,
  fetchBrands,
  mergeBrand,
  renameBrand,
  searchBrands,
  setBrandVerified,
} from "./api";
import type { BrandFilter, Cursor } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "invalid_input", "not_found"].includes(err.message) &&
  count < 1;

export const useBrands = (f: { query: string; filter: BrandFilter }) =>
  useInfiniteQuery({
    queryKey: ["admin-brands", f.query, f.filter],
    queryFn: ({ pageParam }) => fetchBrands({ ...f, after: pageParam }),
    initialPageParam: null as Cursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });

export const useBrandDetail = (id: string | null) =>
  useQuery({
    queryKey: ["admin-brand", id],
    queryFn: () => fetchBrandDetail(id!),
    enabled: id !== null,
    retry: noRetry,
  });

export function useSetVerified() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: setBrandVerified,
    onSuccess: (_, vars) => {
      done(vars.verified ? "brands.verified" : "brands.unverified");
      return Promise.all([
        qc.invalidateQueries({ queryKey: ["admin-brands"] }),
        qc.invalidateQueries({ queryKey: ["admin-brand"] }),
      ]);
    },
  });
}

function useBrandWrite<A, R>(fn: (a: A) => Promise<R>, doneKey: string) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      done(doneKey);
      return Promise.all([
        qc.invalidateQueries({ queryKey: ["admin-brands"] }),
        qc.invalidateQueries({ queryKey: ["admin-brand"] }),
      ]);
    },
  });
}
export const useRenameBrand = () => useBrandWrite(renameBrand, "brands.renamed");
export const useMergeBrand = () => useBrandWrite(mergeBrand, "brands.merged");
export const useDeleteBrand = () => useBrandWrite(deleteBrand, "brands.deleted");

/** Brands whose name contains the words (two characters or more), for choosing a merge target. */
export const useBrandSearch = (query: string) =>
  useQuery({
    queryKey: ["admin-brand-search", query],
    queryFn: () => searchBrands(query),
    enabled: query.trim().length >= 2,
    retry: noRetry,
  });
