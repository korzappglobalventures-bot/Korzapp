import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchPickupHours, savePickupHours } from "./api";

const key = ["seller-pickup-hours"] as const;

export const usePickupHours = () =>
  useQuery({ queryKey: key, queryFn: fetchPickupHours, retry: false, staleTime: 30_000 });

export function useSavePickupHours() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: savePickupHours,
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
}
