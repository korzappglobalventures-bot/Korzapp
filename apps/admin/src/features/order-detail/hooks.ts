import { useQuery } from "@tanstack/react-query";
import { fetchAdminOrderDetail } from "./api";

export function useAdminOrderDetail(orderId: string) {
  return useQuery({
    queryKey: ["admin-order-detail", orderId],
    queryFn: () => fetchAdminOrderDetail(orderId),
    retry: (count, err) => err.message !== "forbidden" && err.message !== "not_found" && count < 1,
  });
}
