import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchProductCapacity,
  fetchStockRule,
  setPauseAtZero,
  setProductCapacity,
} from "./ops-api";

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

const stockRuleKey = (id: string) => ["seller-stock-rule", id] as const;

export const useStockRule = (productId: string, enabled: boolean) =>
  useQuery({
    queryKey: stockRuleKey(productId),
    queryFn: () => fetchStockRule(productId),
    enabled,
    retry: false,
  });

export function useSetPauseAtZero(productId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: setPauseAtZero,
    onSuccess: (rule) => qc.setQueryData(stockRuleKey(productId), rule),
  });
}
