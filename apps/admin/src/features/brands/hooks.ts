import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  return useMutation({
    mutationFn: setBrandVerified,
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["admin-brands"] }),
        qc.invalidateQueries({ queryKey: ["admin-brand"] }),
      ]),
  });
}

function useBrandWrite<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["admin-brands"] }),
        qc.invalidateQueries({ queryKey: ["admin-brand"] }),
      ]),
  });
}
export const useRenameBrand = () => useBrandWrite(renameBrand);
export const useMergeBrand = () => useBrandWrite(mergeBrand);
export const useDeleteBrand = () => useBrandWrite(deleteBrand);

/** Brands whose name contains the words (two characters or more), for choosing a merge target. */
export const useBrandSearch = (query: string) =>
  useQuery({
    queryKey: ["admin-brand-search", query],
    queryFn: () => searchBrands(query),
    enabled: query.trim().length >= 2,
    retry: noRetry,
  });
