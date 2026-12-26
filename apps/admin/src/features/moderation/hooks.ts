import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  fetchDuplicateGroups,
  fetchFlags,
  fetchSellerLicences,
  removeSellerLicence,
  saveSellerLicence,
  verifySellerLicence,
  fetchQueue,
  fetchReviewProduct,
  fetchTakedownState,
  findProducts,
  liftTakedown,
  markDuplicate,
  reviewProduct,
  takedownProduct,
} from "./api";
import type { QueueCursor } from "./schema";

export function useModerationQueue({ enabled = true }: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    enabled,
    queryKey: ["moderation-queue"],
    queryFn: ({ pageParam }) => fetchQueue(pageParam),
    initialPageParam: null as QueueCursor | null,
    getNextPageParam: (last) => last.next,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });
}

export function useReviewProduct(productId: string) {
  return useQuery({
    queryKey: ["moderation-product", productId],
    queryFn: () => fetchReviewProduct(productId),
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && count < 1,
  });
}

export function useDecision(productId: string) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: reviewProduct,
    onSuccess: (product, vars) => {
      done(vars.decision === "approve" ? "moderation.approved" : "moderation.rejected");
      qc.setQueryData(["moderation-product", productId], product);
      void qc.invalidateQueries({ queryKey: ["moderation-queue"] });
    },
    onError: (e) => {
      if (["stale_version", "not_reviewable"].includes(e.message))
        void qc.invalidateQueries({ queryKey: ["moderation-product", productId] });
    },
  });
}

/** Banned-word matches for the products on screen. A failure only means no flags are shown: the queue still works. */
export const useModerationFlags = (ids: string[]) =>
  useQuery({
    queryKey: ["moderation-flags", ids],
    queryFn: () => fetchFlags(ids),
    enabled: ids.length > 0,
    retry: false,
  });

export const useTakedownState = (productId: string, enabled: boolean) =>
  useQuery({
    queryKey: ["moderation-takedown", productId],
    queryFn: () => fetchTakedownState(productId),
    enabled,
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && count < 1,
  });

export const useFindProducts = (query: string) =>
  useQuery({
    queryKey: ["moderation-find", query.trim()],
    queryFn: () => findProducts(query),
    enabled: query.trim().length >= 2,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });

function useTakedownWrite(productId: string, fn: typeof takedownProduct, doneKey: string) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      done(doneKey);
      void qc.invalidateQueries({ queryKey: ["moderation-product", productId] });
      void qc.invalidateQueries({ queryKey: ["moderation-takedown", productId] });
      void qc.invalidateQueries({ queryKey: ["moderation-queue"] });
      void qc.invalidateQueries({ queryKey: ["moderation-find"] });
    },
    onError: (e) => {
      if (e.message === "stale_version") {
        void qc.invalidateQueries({ queryKey: ["moderation-product", productId] });
        void qc.invalidateQueries({ queryKey: ["moderation-takedown", productId] });
      }
    },
  });
}
export const useTakedown = (productId: string) =>
  useTakedownWrite(productId, takedownProduct, "moderation.takedown");
export const useLiftTakedown = (productId: string) =>
  useTakedownWrite(productId, liftTakedown, "moderation.takedownLifted");

export const useDuplicateGroups = () =>
  useQuery({
    queryKey: ["moderation-duplicates"],
    queryFn: fetchDuplicateGroups,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });

export function useMarkDuplicate() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: markDuplicate,
    onSuccess: () => done("moderation.duplicateMarked"),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["moderation-duplicates"] });
      void qc.invalidateQueries({ queryKey: ["moderation-queue"] });
    },
  });
}

const LIC_KEY = (sellerId: string) => ["moderation-licences", sellerId];
export const useSellerLicences = (sellerId: string) =>
  useQuery({
    queryKey: LIC_KEY(sellerId),
    queryFn: () => fetchSellerLicences(sellerId),
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && count < 1,
  });

function useLicenceWrite<A extends { sellerId: string }>(
  fn: (a: A) => Promise<unknown>,
  doneKey: string,
) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => done(doneKey),
    onSettled: (_d, _e, a) => void qc.invalidateQueries({ queryKey: LIC_KEY(a.sellerId) }),
  });
}
export const useSaveSellerLicence = () =>
  useLicenceWrite(saveSellerLicence, "moderation.licenceSaved");
export const useVerifySellerLicence = () =>
  useLicenceWrite(verifySellerLicence, "moderation.licenceVerified");
export const useRemoveSellerLicence = () =>
  useLicenceWrite(removeSellerLicence, "moderation.licenceRemoved");
