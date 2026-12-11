import { useInfiniteQuery } from "@tanstack/react-query";
import { fetchKycQueue } from "./api";
import type { KycStatus } from "./filters";
import type { KycCursor } from "./schema";

export function useKycQueue(status: KycStatus) {
  return useInfiniteQuery({
    queryKey: ["kyc-queue", status],
    queryFn: ({ pageParam }) => fetchKycQueue(status, pageParam),
    initialPageParam: null as KycCursor | null,
    getNextPageParam: (last) => last.next,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });
}
