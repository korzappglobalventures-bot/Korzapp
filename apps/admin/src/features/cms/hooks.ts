import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  fetchCollection,
  fetchHome,
  findProducts,
  reorderBanners,
  reorderCollections,
  saveBanner,
  saveCollection,
  setBannerActive,
  setCollectionActive,
  setCollectionItems,
} from "./api";
import { refreshStorefrontHome } from "./revalidate";

const HOME = ["admin-cms-home"] as const;
const retryNetwork = (count: number, err: Error) =>
  /fetch|network|timeout/i.test(err.message) && count < 1;

export const useCmsHome = () =>
  useQuery({ queryKey: HOME, queryFn: fetchHome, retry: retryNetwork });

export const useCollection = (id: string | null) =>
  useQuery({
    queryKey: ["admin-cms-collection", id],
    queryFn: () => fetchCollection(id!),
    enabled: id !== null,
    retry: retryNetwork,
  });

export const useProductSearch = (q: string) =>
  useQuery({
    queryKey: ["admin-cms-find", q],
    queryFn: () => findProducts(q),
    enabled: q.trim().length >= 2,
    retry: false,
    staleTime: 30_000,
  });

/** Every write refreshes the home list; a stale or failed one refreshes too so the screen shows the truth. */
function useWrite<A, R>(
  fn: (a: A) => Promise<R>,
  doneKey: string | ((vars: A) => string),
  extra?: (qc: ReturnType<typeof useQueryClient>, r: R) => void,
) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation<R, Error, A>({
    mutationFn: fn,
    onSuccess: (r, vars) => {
      done(typeof doneKey === "function" ? doneKey(vars) : doneKey);
      void qc.invalidateQueries({ queryKey: HOME });
      void refreshStorefrontHome();
      extra?.(qc, r);
    },
    onError: (e) => {
      if (e.message === "stale_version") {
        void qc.invalidateQueries({ queryKey: HOME });
        void qc.invalidateQueries({ queryKey: ["admin-cms-collection"] });
      }
    },
  });
}

export const useSaveBanner = () => useWrite(saveBanner, "cms.bannerSaved");
export const useSetBannerActive = () =>
  useWrite(setBannerActive, (v) => (v.active ? "cms.bannerShown" : "cms.bannerHidden"));
export const useReorderBanners = () => useWrite(reorderBanners, "cms.bannersReordered");
export const useSaveCollection = () => useWrite(saveCollection, "cms.collectionSaved");
export const useSetCollectionActive = () =>
  useWrite(setCollectionActive, (v) => (v.active ? "cms.collectionShown" : "cms.collectionHidden"));
export const useReorderCollections = () => useWrite(reorderCollections, "cms.collectionsReordered");
export const useSetCollectionItems = () =>
  useWrite(setCollectionItems, "cms.collectionItemsSaved", (qc, detail) =>
    qc.setQueryData(["admin-cms-collection", detail.id], detail),
  );
