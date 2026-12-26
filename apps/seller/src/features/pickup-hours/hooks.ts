import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { fetchPickupHours, savePickupHours } from "./api";

const key = ["seller-pickup-hours"] as const;

export const usePickupHours = () =>
  useQuery({ queryKey: key, queryFn: fetchPickupHours, retry: false, staleTime: 30_000 });

export function useSavePickupHours() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: savePickupHours,
    onSuccess: () => {
      done("pickupHours.saved");
      return qc.invalidateQueries({ queryKey: key });
    },
  });
}
