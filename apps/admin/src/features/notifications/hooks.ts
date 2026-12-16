import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import * as api from "./api";
import type { Status, Window } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "invalid_input"].includes(err.message) && count < 1;

export const useOverview = (window: Window) =>
  useQuery({
    queryKey: ["admin-notify", "overview", window],
    queryFn: () => api.fetchOverview(window),
    retry: noRetry,
    refetchInterval: 60_000,
  });

export const useJobs = (status: Status, template: string | null) =>
  useInfiniteQuery({
    queryKey: ["admin-notify", "jobs", status, template],
    queryFn: ({ pageParam }) => api.fetchJobs(status, template, pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });
