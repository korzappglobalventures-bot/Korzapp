import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import * as api from "./api";
import type { QueueCursor, QueueScope, QueueSort, TicketStatus } from "./schema";

const retry = (count: number, err: Error) =>
  /fetch|network|timeout/i.test(err.message) && count < 1;

export const useSupportQueue = (
  status: TicketStatus | null,
  scope: QueueScope,
  sellerId: string | null = null,
  sort: QueueSort = "newest",
  { enabled = true }: { enabled?: boolean } = {},
) =>
  useInfiniteQuery({
    enabled,
    queryKey: ["admin-support", "queue", status, scope, sellerId, sort],
    queryFn: ({ pageParam }) => api.fetchQueue(status, scope, pageParam, sellerId, sort),
    initialPageParam: null as QueueCursor | null,
    getNextPageParam: (last) => last.next,
    retry,
  });

/** The shops with tickets. A failure only empties the dropdown; the queue still works. */
export const useSellerOptions = () =>
  useQuery({
    queryKey: ["admin-support", "seller-options"],
    queryFn: api.fetchSellerOptions,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

/** Messages come oldest first, a page at a time; the ticket header is read from the newest page. */
export const useThread = (ticketId: string) =>
  useInfiniteQuery({
    queryKey: ["admin-support", "thread", ticketId],
    queryFn: ({ pageParam }) => api.fetchThread(ticketId, pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.messages_next ?? null,
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && retry(count, err),
  });

/** Any ticket write makes the queue and the thread stale. */
export function useTicketAction<A>(
  fn: (a: A) => Promise<unknown>,
  doneKey: string | ((a: A) => string),
) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<unknown, Error, A>({
    mutationFn: fn,
    onSuccess: (_d, a) => {
      done(typeof doneKey === "function" ? doneKey(a) : doneKey);
      return qc.invalidateQueries({ queryKey: ["admin-support"] });
    },
  });
}

/** The picker is a convenience: when the list cannot load, the screen keeps "assign to me" and "unassign". */
export const useSupportStaff = () =>
  useQuery({
    queryKey: ["admin-support", "staff"],
    queryFn: api.fetchStaff,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

export const useCurrentUserId = () =>
  useQuery({ queryKey: ["admin-support", "me"], queryFn: api.currentUserId, staleTime: Infinity });

/** The pictures on a ticket, by message id. Links last five minutes, so the list is refreshed a little before that. */
export const useTicketPictures = (ticketId: string) =>
  useQuery({
    queryKey: ["admin-support", "pictures", ticketId],
    queryFn: () => api.fetchPictures(ticketId),
    staleTime: 4 * 60 * 1000,
    retry: false,
  });
