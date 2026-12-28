import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import {
  addPincodes,
  deleteFeeBand,
  deleteHoliday,
  fetchFeeBands,
  fetchHolidays,
  fetchPincodes,
  removePincode,
  saveFeeBand,
  saveHoliday,
} from "./api";
import type { PincodeKind } from "./schema";

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "invalid_input"].includes(err.message) && count < 1;

function useWrite<A, R>(fn: (a: A) => Promise<R>, key: string[], doneKey: string) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      done(doneKey);
      void qc.invalidateQueries({ queryKey: key });
    },
  });
}

export const useHolidays = () =>
  useQuery({ queryKey: ["pl-holidays"], queryFn: fetchHolidays, retry: noRetry });
export const useSaveHoliday = () => useWrite(saveHoliday, ["pl-holidays"], "lists.holidaySaved");
export const useDeleteHoliday = () =>
  useWrite(deleteHoliday, ["pl-holidays"], "lists.holidayDeleted");

export const useFeeBands = () =>
  useQuery({ queryKey: ["pl-bands"], queryFn: fetchFeeBands, retry: noRetry });
export const useSaveFeeBand = () => useWrite(saveFeeBand, ["pl-bands"], "lists.bandSaved");
export const useDeleteFeeBand = () => useWrite(deleteFeeBand, ["pl-bands"], "lists.bandDeleted");

export const usePincodes = (kind: PincodeKind, prefix: string) =>
  useInfiniteQuery({
    queryKey: ["pl-pincodes", kind, prefix],
    queryFn: ({ pageParam }) => fetchPincodes({ kind, prefix, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    retry: noRetry,
  });
export const useAddPincodes = () => useWrite(addPincodes, ["pl-pincodes"], "lists.pincodesAdded");
export const useRemovePincode = () =>
  useWrite(removePincode, ["pl-pincodes"], "lists.pincodeRemoved");
