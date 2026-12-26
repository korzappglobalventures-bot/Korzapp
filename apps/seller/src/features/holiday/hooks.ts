import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { endHoliday, fetchHoliday, setHoliday } from "./api";

const key = ["seller-holiday"] as const;

export const useHoliday = () =>
  useQuery({ queryKey: key, queryFn: fetchHoliday, retry: false, staleTime: 30_000 });

export function useSetHoliday() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: setHoliday,
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
}

export function useEndHoliday() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: endHoliday,
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
}
