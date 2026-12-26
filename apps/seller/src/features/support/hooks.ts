import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "./api";
import type { TicketCursor } from "./schema";

export const useTickets = () =>
  useInfiniteQuery({
    queryKey: ["seller-support", "list"],
    queryFn: ({ pageParam }) => api.fetchTickets(pageParam),
    initialPageParam: null as TicketCursor | null,
    getNextPageParam: (last) => last.next,
    retry: false,
  });

export const useThread = (ticketId: string) =>
  useInfiniteQuery({
    queryKey: ["seller-support", "thread", ticketId],
    queryFn: ({ pageParam }) => api.fetchThread(ticketId, pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.messages_next ?? null,
    retry: false,
  });

export function useSupportAction<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation<R, Error, A>({
    mutationFn: fn,
    onSuccess: (r) => qc.invalidateQueries({ queryKey: ["seller-support"] }).then(() => r),
  });
}

/** The pictures on a ticket, by message id. Links last five minutes, so the list is refreshed a little before that. */
export const useTicketPictures = (ticketId: string) =>
  useQuery({
    queryKey: ["seller-support", "pictures", ticketId],
    queryFn: () => api.fetchPictures(ticketId),
    staleTime: 4 * 60 * 1000,
    retry: false,
  });
