import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { fetchCustomerDetail, fetchCustomers } from "./api";
import type { CustomersSearch } from "./filters";
import type { CustomersCursor } from "./schema";

/** A refused call is never retried: a retry of a lookup would only spend the staff member's hourly limit and write another audit row. */
const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_found", "invalid_input", "rate_limited", "not_authenticated"].includes(
    err.message,
  ) && count < 1;

/** A phone / order / ticket / grievance search writes an audit row each time it runs, so the result is kept and not refetched on focus. */
export function useCustomers(search: CustomersSearch) {
  return useInfiniteQuery({
    queryKey: ["admin-customers", search],
    queryFn: ({ pageParam }) => fetchCustomers(search, pageParam),
    initialPageParam: null as CustomersCursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 60_000,
  });
}

/** Every open writes an audit row, so the result is not refetched on focus or remount. */
export function useCustomerDetail(customerId: string) {
  return useQuery({
    queryKey: ["admin-customer-detail", customerId],
    queryFn: () => fetchCustomerDetail(customerId),
    retry: noRetry,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 60_000,
  });
}
