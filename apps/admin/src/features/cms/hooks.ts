import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  extra?: (qc: ReturnType<typeof useQueryClient>, r: R) => void,
) {
  const qc = useQueryClient();
  return useMutation<R, Error, A>({
    mutationFn: fn,
    onSuccess: (r) => {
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

export const useSaveBanner = () => useWrite(saveBanner);
export const useSetBannerActive = () => useWrite(setBannerActive);
export const useReorderBanners = () => useWrite(reorderBanners);
export const useSaveCollection = () => useWrite(saveCollection);
export const useSetCollectionActive = () => useWrite(setCollectionActive);
export const useReorderCollections = () => useWrite(reorderCollections);
export const useSetCollectionItems = () =>
  useWrite(setCollectionItems, (qc, detail) =>
    qc.setQueryData(["admin-cms-collection", detail.id], detail),
  );
