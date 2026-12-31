import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { decideSubscription, fetchPlans, fetchQueue, recordPayment, savePlan } from "./api";
import type { SubscriptionStatus } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "invalid_input"].includes(err.message) && count < 1;

export const usePlans = () =>
  useQuery({ queryKey: ["admin-subscription-plans"], queryFn: fetchPlans, retry: noRetry });

export const useQueue = (status: SubscriptionStatus | null) =>
  useQuery({
    queryKey: ["admin-subscription-queue", status],
    queryFn: () => fetchQueue(status),
    retry: noRetry,
  });

function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-subscription-plans"] }),
      qc.invalidateQueries({ queryKey: ["admin-subscription-queue"] }),
    ]);
}

export function useSavePlan() {
  const invalidate = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: savePlan,
    onSuccess: () => {
      done("subscriptions.planSaved");
      return invalidate();
    },
  });
}

export function useRecordPayment() {
  const invalidate = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: recordPayment,
    onSuccess: () => {
      done("subscriptions.paymentRecorded");
      return invalidate();
    },
  });
}

export function useDecideSubscription() {
  const invalidate = useInvalidate();
  const done = useDoneToast();
  return useMutation({
    mutationFn: decideSubscription,
    onSuccess: (_void, vars) => {
      done(vars.decision === "approve" ? "subscriptions.approved" : "subscriptions.rejected");
      return invalidate();
    },
  });
}
