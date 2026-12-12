import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchNotifications, fetchUnreadCount, markRead } from "./api";
import type { NotificationCursor } from "./schema";

const BELL_REFRESH_MS = 60_000;

/** The bell's number. It refreshes by itself and when the tab regains focus; a failure just hides the number. */
export const useUnreadCount = () =>
  useQuery({
    queryKey: ["seller-notifications", "unread"],
    queryFn: fetchUnreadCount,
    refetchInterval: BELL_REFRESH_MS,
    retry: false,
  });

export function useNotifications(unreadOnly: boolean) {
  return useInfiniteQuery({
    queryKey: ["seller-notifications", "list", unreadOnly],
    queryFn: ({ pageParam }) => fetchNotifications(pageParam, unreadOnly),
    initialPageParam: null as NotificationCursor | null,
    getNextPageParam: (last) => last.next,
    retry: false,
  });
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[] | null) => markRead(ids),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["seller-notifications"] }),
  });
}
