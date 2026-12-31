import { supabase } from "../../lib/supabase";
import { feePageSchema, type FeePage, type FeeStatus } from "./schema";

/** PostgREST errors carry the machine code in `message` ("forbidden", "invalid_input", ...). */
export class CancellationFeesApiError extends Error {}

export async function waiveFee(input: {
  feeId: string;
  reason: string;
  idempotencyKey: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("admin_waive_cancellation_fee", {
    p_fee_id: input.feeId,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) throw new CancellationFeesApiError(error.message);
}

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
