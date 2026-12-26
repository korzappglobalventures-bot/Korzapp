import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { endHoliday, fetchHoliday, setHoliday } from "./api";

const key = ["seller-holiday"] as const;

export const useHoliday = () =>
  useQuery({ queryKey: key, queryFn: fetchHoliday, retry: false, staleTime: 30_000 });

export function useSetHoliday() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: setHoliday,
    onSuccess: () => {
      done("holiday.set");
      return qc.invalidateQueries({ queryKey: key });
    },
  });
}

export function useEndHoliday() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: endHoliday,
    onSuccess: () => {
      done("holiday.ended");
      return qc.invalidateQueries({ queryKey: key });
    },
  });
}
