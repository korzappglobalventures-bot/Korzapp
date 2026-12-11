import { useInfiniteQuery } from "@tanstack/react-query";
import { fetchSellerProducts } from "./api";
import type { ProductStatus } from "./filters";
import type { ProductsCursor } from "./schema";

export function useSellerProducts(status: ProductStatus | undefined, query: string | undefined) {
  return useInfiniteQuery({
    queryKey: ["seller-products", status ?? "all", query ?? ""],
    queryFn: ({ pageParam }) => fetchSellerProducts(status, query, pageParam),
    initialPageParam: null as ProductsCursor | null,
    getNextPageParam: (last) => last.next,
    retry: 1,
  });
}
