import { useInfiniteQuery } from "@tanstack/react-query";
import { fetchEarnings } from "./api";
import type { EarningsCursor } from "./schema";

export function useEarnings() {
  return useInfiniteQuery({
    queryKey: ["seller-earnings"],
    queryFn: ({ pageParam }) => fetchEarnings(pageParam),
    initialPageParam: null as EarningsCursor | null,
    getNextPageParam: (last) => last.next,
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
}
