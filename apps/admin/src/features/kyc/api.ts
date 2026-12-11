import { supabase } from "../../lib/supabase";
import { KYC_PAGE_SIZE, type KycStatus } from "./filters";
import { kycPageSchema, type KycCursor, type KycPage } from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden"). */
export class KycApiError extends Error {}

/** One keyset page (migration 0047). `after` is the cursor the previous page returned. */
export async function fetchKycQueue(status: KycStatus, after: KycCursor | null): Promise<KycPage> {
  const { data, error } = await supabase.schema("api").rpc("kyc_queue", {
    p_status: status,
    p_limit: KYC_PAGE_SIZE,
    p_after: after,
  });
  if (error) throw new KycApiError(error.message);
  return kycPageSchema.parse(data);
}
