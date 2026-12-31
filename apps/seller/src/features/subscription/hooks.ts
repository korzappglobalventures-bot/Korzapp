import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { fetchMySubscription, fetchPlans, requestSubscription, setSponsoredProduct } from "./api";

export const usePlans = () =>
  useQuery({ queryKey: ["seller-subscription-plans"], queryFn: fetchPlans, retry: 1 });

export const useMySubscription = () =>
  useQuery({ queryKey: ["seller-my-subscription"], queryFn: fetchMySubscription, retry: 1 });

export function useRequestSubscription() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: requestSubscription,
    onSuccess: () => {
      done("subscription.requested");
      void qc.invalidateQueries({ queryKey: ["seller-my-subscription"] });
    },
  });
}

export function useSetSponsoredProduct() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: setSponsoredProduct,
    onSuccess: () => {
      done("subscription.productSet");
      void qc.invalidateQueries({ queryKey: ["seller-my-subscription"] });
    },
  });
}
