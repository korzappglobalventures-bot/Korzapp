import { useQuery } from "@tanstack/react-query";
import { fetchLicences } from "./api";

export const useLicences = () =>
  useQuery({
    queryKey: ["seller-licences"],
    queryFn: fetchLicences,
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
