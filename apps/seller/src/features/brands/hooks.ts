import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSellerId } from "../products/hooks";
import { deleteBrand, fetchMyBrands, renameBrand } from "./api";

export const useMyBrands = () => {
  const sellerId = useSellerId();
  return useQuery({
    queryKey: ["seller-my-brands", sellerId.data],
    queryFn: () => fetchMyBrands(sellerId.data as string),
    enabled: Boolean(sellerId.data),
    retry: false,
  });
};

function useBrandWrite<A>(fn: (a: A) => Promise<void>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["seller-my-brands"] });
      void qc.invalidateQueries({ queryKey: ["seller-brands"] });
    },
  });
}

export const useRenameBrand = () => useBrandWrite(renameBrand);
export const useDeleteBrand = () => useBrandWrite(deleteBrand);
