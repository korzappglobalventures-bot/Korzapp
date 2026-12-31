import { supabase } from "../../lib/supabase";
import { feePageSchema, type FeePage, type FeeStatus } from "./schema";

/** PostgREST errors carry the machine code in `message` ("forbidden", "invalid_input", ...). */
export class CancellationFeesApiError extends Error {}

export type FeeCursor = { created_at: string; id: string } | null;

export async function fetchFees(status: FeeStatus | null, after: FeeCursor): Promise<FeePage> {
  const { data, error } = await supabase.schema("api").rpc("admin_cancellation_fees", {
    p_status: status,
    p_limit: 25,
    p_after: after,
  });
  if (error) throw new CancellationFeesApiError(error.message);
  return feePageSchema.parse(data);
}
