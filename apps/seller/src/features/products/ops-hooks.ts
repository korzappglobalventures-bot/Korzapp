import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchProductCapacity, setProductCapacity } from "./ops-api";

const capacityKey = (id: string) => ["seller-product-capacity", id] as const;

export const useProductCapacity = (productId: string, enabled: boolean) =>
  useQuery({
    queryKey: capacityKey(productId),
    queryFn: () => fetchProductCapacity(productId),
    enabled,
    retry: false,
  });

export function useSetProductCapacity(productId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: setProductCapacity,
    onSuccess: () => void qc.invalidateQueries({ queryKey: capacityKey(productId) }),
  });
}
