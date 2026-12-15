import { supabase } from "../../lib/supabase";
import { RETURNS_PAGE_SIZE, DEFAULT_GROUP, type ReturnsSearch } from "./filters";
import {
  returnDetailSchema,
  returnsPageSchema,
  type ReturnDetail,
  type ReturnsCursor,
  type ReturnsPage,
} from "./schema";

/** PostgREST errors carry the machine code in `message` ("forbidden", "not_found", "invalid_state", ...). */
export class ReturnsApiError extends Error {}

const fail = (error: { message: string }) => new ReturnsApiError(error.message);

export async function fetchReturns(
  search: ReturnsSearch,
  after: ReturnsCursor | null,
): Promise<ReturnsPage> {
  const { data, error } = await supabase.schema("api").rpc("admin_returns_queue", {
    p_group: search.group ?? DEFAULT_GROUP,
    p_search: search.q ?? null,
    p_limit: RETURNS_PAGE_SIZE,
    p_after_at: after?.at ?? null,
    p_after_id: after?.id ?? null,
  });
  if (error) throw fail(error);
  return returnsPageSchema.parse(data);
}

export async function fetchReturnDetail(id: string): Promise<ReturnDetail> {
  const { data, error } = await supabase.schema("api").rpc("admin_return_detail", { p_id: id });
  if (error) throw fail(error);
  return returnDetailSchema.parse(data);
}

/** Staff answer for the seller: accept (pickup or drop-off, also to overrule a rejection) or reject. A reason is always required. */
export async function decideReturn(args: {
  id: string;
  decision: "accept" | "reject";
  mode: "pickup" | "dropoff" | null;
  reason: string;
}): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc("admin_return_decide", {
    p_id: args.id,
    p_decision: args.decision,
    p_mode: args.mode,
    p_reason: args.reason,
  });
  if (error) throw fail(error);
  return data;
}

/**
 * A link that works for one minute. The private bucket's read policy (api.return_evidence_readable) lets staff with returns.view
 * read a file that is recorded on a return; any other path is refused by storage.
 */
export async function evidenceUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from("return-evidence").createSignedUrl(path, 60);
  if (error || !data?.signedUrl) throw new ReturnsApiError("photo_failed");
  return data.signedUrl;
}
