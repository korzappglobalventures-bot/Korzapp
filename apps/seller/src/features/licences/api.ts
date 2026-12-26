import { supabase } from "../../lib/supabase";
import { licencesSchema, type LicenceRow } from "./schema";

export class LicencesApiError extends Error {}

export async function fetchLicences(): Promise<LicenceRow[]> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_my_licences", { p_seller_id: null });
  if (error) throw new LicencesApiError(error.message);
  return licencesSchema.parse(data).checklist;
}
