import { supabase } from "../../lib/supabase";
import {
  returnAnswerSchema,
  returnDetailSchema,
  returnsPageSchema,
  type AcceptMode,
  type ReturnAnswer,
  type ReturnCursor,
  type ReturnDetail,
  type ReturnGroup,
  type ReturnsPage,
} from "./schema";

export class ReturnsApiError extends Error {}
export const RETURNS_PAGE_SIZE = 20;
export const EVIDENCE_BUCKET = "return-evidence";
/** A signed link lives this many seconds; the screen asks for a new one when it is reloaded. */
export const EVIDENCE_URL_SECONDS = 60;

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new ReturnsApiError(error.message);
  return data;
}

export async function fetchReturns(
  group: ReturnGroup | null,
  after: ReturnCursor | null,
): Promise<ReturnsPage> {
  return returnsPageSchema.parse(
    await call("seller_returns", {
      p_group: group,
      p_limit: RETURNS_PAGE_SIZE,
      p_after_at: after?.at ?? null,
      p_after_id: after?.id ?? null,
    }),
  );
}

export async function fetchReturn(returnId: string): Promise<ReturnDetail> {
  return returnDetailSchema.parse(await call("seller_return_detail", { p_id: returnId }));
}

/** `mode` null accepts the way the customer chose. */
export async function acceptReturn(a: {
  returnId: string;
  mode: AcceptMode | null;
}): Promise<ReturnAnswer> {
  return returnAnswerSchema.parse(
    await call("seller_accept_return", { p_id: a.returnId, p_mode: a.mode }),
  );
}

export async function rejectReturn(a: { returnId: string; reason: string }): Promise<ReturnAnswer> {
  return returnAnswerSchema.parse(
    await call("seller_reject_return", { p_id: a.returnId, p_reason: a.reason }),
  );
}

/** A short-lived link to one photo in the private bucket. The storage policy lets only the request's seller read it. */
export async function fetchEvidenceUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(EVIDENCE_BUCKET)
    .createSignedUrl(path, EVIDENCE_URL_SECONDS);
  if (error || !data?.signedUrl) throw new ReturnsApiError(error?.message ?? "no_url");
  return data.signedUrl;
}
