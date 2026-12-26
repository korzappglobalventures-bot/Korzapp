import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { fetchLicences, saveFssai } from "./api";

export const useLicences = () =>
  useQuery({
    queryKey: ["seller-licences"],
    queryFn: fetchLicences,
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });

/** Saving the FSSAI number refreshes the checklist and every product screen (its "before you can send it" list may change). */
export function useSaveFssai() {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: saveFssai,
    onSuccess: () => {
      done("licences.fssaiSaved");
      void qc.invalidateQueries({ queryKey: ["seller-licences"] });
      void qc.invalidateQueries({ queryKey: ["seller-product"] });
    },
  });
}
