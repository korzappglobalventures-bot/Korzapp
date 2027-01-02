import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { fetchMakerDetail, fetchMakerQueue, revokeMaker, reviewMaker } from "./api";
import type { MakerStatusTab } from "./filters";
import type { MakerCursor } from "./schema";

export function useMakerQueue(
  status: MakerStatusTab,
  { enabled = true }: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    enabled,
    queryKey: ["maker-queue", status],
    queryFn: ({ pageParam }) => fetchMakerQueue(status, pageParam),
    initialPageParam: null as MakerCursor | null,
    getNextPageParam: (last) => last.next,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });
}

const detailKey = (id: string) => ["maker-detail", id] as const;

export function useMakerDetail(id: string) {
  return useQuery({
    queryKey: detailKey(id),
    queryFn: () => fetchMakerDetail(id),
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && count < 1,
  });
}

/** A write refreshes the request and the queues from the server; a stale or already-decided request reloads itself. */
function useWrite<A>(
  id: string,
  fn: (args: A) => Promise<unknown>,
  doneKey: string | ((vars: A) => string),
) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<unknown, Error, A>({
    mutationFn: fn,
    onSuccess: (_, vars) => {
      done(typeof doneKey === "function" ? doneKey(vars) : doneKey);
      void qc.invalidateQueries({ queryKey: detailKey(id) });
      void qc.invalidateQueries({ queryKey: ["maker-queue"] });
    },
    onError: (e) => {
      if (["stale_version", "not_reviewable", "not_revocable"].includes(e.message))
        void qc.invalidateQueries({ queryKey: detailKey(id) });
    },
  });
}

export const useReviewMaker = (id: string) =>
  useWrite(id, reviewMaker, (v) =>
    v.decision === "approve" ? "maker.approved" : "maker.rejected",
  );
export const useRevokeMaker = (id: string) => useWrite(id, revokeMaker, "maker.revoked");
