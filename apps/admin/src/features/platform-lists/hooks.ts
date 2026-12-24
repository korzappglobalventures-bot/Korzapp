import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteFeeBand,
  deleteHoliday,
  fetchFeeBands,
  fetchHolidays,
  saveFeeBand,
  saveHoliday,
} from "./api";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "invalid_input"].includes(err.message) && count < 1;

function useWrite<A, R>(fn: (a: A) => Promise<R>, key: string[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  });
}

export const useHolidays = () =>
  useQuery({ queryKey: ["pl-holidays"], queryFn: fetchHolidays, retry: noRetry });
export const useSaveHoliday = () => useWrite(saveHoliday, ["pl-holidays"]);
export const useDeleteHoliday = () => useWrite(deleteHoliday, ["pl-holidays"]);

export const useFeeBands = () =>
  useQuery({ queryKey: ["pl-bands"], queryFn: fetchFeeBands, retry: noRetry });
export const useSaveFeeBand = () => useWrite(saveFeeBand, ["pl-bands"]);
export const useDeleteFeeBand = () => useWrite(deleteFeeBand, ["pl-bands"]);
