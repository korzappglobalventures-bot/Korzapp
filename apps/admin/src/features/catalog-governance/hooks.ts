import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  addBannedKeyword,
  createCategory,
  decideHsn,
  deleteAttribute,
  fetchAttributes,
  fetchBannedKeywords,
  fetchCategories,
  fetchCategoryDetail,
  fetchHsnProposals,
  fetchHsnRates,
  proposeHsn,
  removeBannedKeyword,
  deleteLicenceKind,
  fetchLicenceKinds,
  saveLicenceKind,
  saveAttribute,
  setCategoryNameHi,
  updateCategory,
  withdrawHsn,
} from "./api";
import type { HsnCursor } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_found", "invalid_input", "not_authenticated"].includes(err.message) &&
  count < 1;

export const useCategories = () =>
  useQuery({ queryKey: ["gov-categories"], queryFn: fetchCategories, retry: noRetry });

export const useCategoryDetail = (id: string) =>
  useQuery({
    queryKey: ["gov-category", id],
    queryFn: () => fetchCategoryDetail(id),
    retry: noRetry,
  });

export const useAttributes = (id: string | null) =>
  useQuery({
    queryKey: ["gov-attributes", id],
    queryFn: () => fetchAttributes(id as string),
    enabled: id !== null,
    retry: noRetry,
  });

/** A write refreshes the tree, the open category and its attributes from the server. */
function useWrite<A>(fn: (args: A) => Promise<unknown>, keys: string[], doneKey: string) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<unknown, Error, A>({
    mutationFn: fn,
    onSuccess: () => {
      done(doneKey);
      for (const k of keys) void qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

export const useCreateCategory = () =>
  useWrite(createCategory, ["gov-categories"], "governance.categoryCreated");
export const useUpdateCategory = () =>
  useWrite(
    updateCategory,
    ["gov-categories", "gov-category", "gov-attributes"],
    "governance.categoryUpdated",
  );
export const useSetCategoryNameHi = () =>
  useWrite(setCategoryNameHi, ["gov-categories", "gov-category"], "governance.categoryNameHiSaved");
export const useSaveAttribute = () =>
  useWrite(
    saveAttribute,
    ["gov-attributes", "gov-categories", "gov-category"],
    "governance.attributeSaved",
  );
export const useDeleteAttribute = () =>
  useWrite(
    deleteAttribute,
    ["gov-attributes", "gov-categories", "gov-category"],
    "governance.attributeDeleted",
  );

export const useHsnRates = (q: string | null, status: string | null) =>
  useInfiniteQuery({
    queryKey: ["gov-hsn-rates", q, status],
    queryFn: ({ pageParam }) => fetchHsnRates(q, status, pageParam),
    initialPageParam: null as HsnCursor | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });

export const useHsnProposals = (status: string | null) =>
  useQuery({
    queryKey: ["gov-hsn-proposals", status],
    queryFn: () => fetchHsnProposals(status),
    retry: noRetry,
  });

const HSN_KEYS = ["gov-hsn-rates", "gov-hsn-proposals"];
export const useProposeHsn = () => useWrite(proposeHsn, HSN_KEYS, "governance.hsnProposed");
export const useDecideHsn = () => useWrite(decideHsn, HSN_KEYS, "governance.hsnDecided");
export const useWithdrawHsn = () => useWrite(withdrawHsn, HSN_KEYS, "governance.hsnWithdrawn");

export const useBannedKeywords = () =>
  useQuery({ queryKey: ["gov-banned"], queryFn: fetchBannedKeywords, retry: noRetry });
export const useAddBannedKeyword = () =>
  useWrite(addBannedKeyword, ["gov-banned"], "governance.bannedAdded");
export const useRemoveBannedKeyword = () =>
  useWrite(removeBannedKeyword, ["gov-banned"], "governance.bannedRemoved");

export const useLicenceKinds = () =>
  useQuery({ queryKey: ["gov-licence-kinds"], queryFn: fetchLicenceKinds, retry: noRetry });
export const useSaveLicenceKind = () =>
  useWrite(saveLicenceKind, ["gov-licence-kinds"], "governance.licenceKindSaved");
export const useDeleteLicenceKind = () =>
  useWrite(deleteLicenceKind, ["gov-licence-kinds"], "governance.licenceKindDeleted");
