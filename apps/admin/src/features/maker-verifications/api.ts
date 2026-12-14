import { supabase } from "../../lib/supabase";
import { MAKER_PAGE_SIZE, type MakerStatusTab } from "./filters";
import {
  makerDetailSchema,
  makerPageSchema,
  type MakerCursor,
  type MakerDetail,
  type MakerPage,
} from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden", "maker_checker"). */
export class MakerApiError extends Error {}

export async function fetchMakerQueue(
  status: MakerStatusTab,
  after: MakerCursor | null,
): Promise<MakerPage> {
  const { data, error } = await supabase.schema("api").rpc("maker_verification_queue", {
    p_status: status,
    p_limit: MAKER_PAGE_SIZE,
    p_after: after,
  });
  if (error) throw new MakerApiError(error.message);
  return makerPageSchema.parse(data);
}

/** Opening the detail writes an audit row (it shows the workshop location). */
export async function fetchMakerDetail(id: string): Promise<MakerDetail> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("maker_verification_detail", { p_id: id });
  if (error) throw new MakerApiError(error.message);
  return makerDetailSchema.parse(data);
}

export async function reviewMaker(args: {
  id: string;
  decision: "approve" | "reject";
  reason: string | null;
  expectedVersion: number;
  idempotencyKey: string;
}): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc("review_maker_verification", {
    p_id: args.id,
    p_decision: args.decision,
    p_reason: args.reason,
    p_expected_version: args.expectedVersion,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new MakerApiError(error.message);
  return data;
}

export async function revokeMaker(args: {
  id: string;
  reason: string;
  expectedVersion: number;
  idempotencyKey: string;
}): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc("revoke_maker_badge", {
    p_id: args.id,
    p_reason: args.reason,
    p_expected_version: args.expectedVersion,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new MakerApiError(error.message);
  return data;
}

/** Short-lived signed URL from the maker-evidence-url Edge Function (the database decides who may view, and audits it). */
export async function fetchEvidenceUrl(id: string, index: number): Promise<string> {
  const { data, error } = await supabase.functions.invoke("maker-evidence-url", {
    body: { verification_id: id, index },
  });
  const url = (data as { url?: unknown } | null)?.url;
  if (error || typeof url !== "string") throw new MakerApiError("view_failed");
  return url;
}
