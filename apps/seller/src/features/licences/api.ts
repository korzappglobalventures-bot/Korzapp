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

/** api.seller_save_fssai (migration 0279): the shop's owner records the shop's FSSAI number once; Korza staff verify it. */
export async function saveFssai(args: { number: string; expiresOn: string | null }): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_save_fssai", {
    p_seller_id: null,
    p_number: args.number,
    p_expires_on: args.expiresOn,
  });
  if (error) throw new LicencesApiError(error.message);
}
