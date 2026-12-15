import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { fetchSellerDetail, fetchSellerFunnel, fetchSellers } from "./api";
import type { SellersSearch } from "./filters";
import type { SellersCursor } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_found", "invalid_input"].includes(err.message) && count < 1;

export function useSellers(search: SellersSearch) {
  return useInfiniteQuery({
    queryKey: ["admin-sellers", search],
    queryFn: ({ pageParam }) => fetchSellers(search, pageParam),
    initialPageParam: null as SellersCursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });
}

/** Every open writes an audit row, so the result is not refetched on focus or remount. */
export function useSellerDetail(sellerId: string) {
  return useQuery({
    queryKey: ["admin-seller-detail", sellerId],
    queryFn: () => fetchSellerDetail(sellerId),
    retry: noRetry,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 60_000,
  });
}

export function useSellerFunnel() {
  return useQuery({
    queryKey: ["admin-seller-funnel"],
    queryFn: fetchSellerFunnel,
    retry: noRetry,
    staleTime: 60_000,
  });
}
