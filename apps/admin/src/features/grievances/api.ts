import { supabase } from "../../lib/supabase";
import {
  detailSchema,
  queueSchema,
  type Detail,
  type GrievanceAction,
  type GrievanceStatus,
  type Queue,
  type QueueCursor,
  type QueueScope,
} from "./schema";

/** PostgREST errors carry the machine code in `message`. */
export class GrievanceApiError extends Error {}
export const QUEUE_PAGE_SIZE = 25;

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new GrievanceApiError(error.message);
  return data;
}

export async function fetchQueue(
  status: GrievanceStatus | null,
  scope: QueueScope,
  after: QueueCursor | null,
): Promise<Queue> {
  return queueSchema.parse(
    await call("grievance_queue", {
      p_status: status,
      p_scope: scope,
      p_limit: QUEUE_PAGE_SIZE,
      p_after: after,
    }),
  );
}

/** Opening a grievance writes an audit row on the server (personal data is read). */
export async function fetchDetail(id: string): Promise<Detail> {
  return detailSchema.parse(await call("grievance_detail", { p_id: id }));
}

export interface ActionInput {
  id: string;
  version: number;
  action: GrievanceAction;
  /** Resolution text, rejection or escalation reason, or the reason for coming back from escalated. */
  text: string;
}

export function runAction({ id, version, action, text }: ActionInput): Promise<unknown> {
  switch (action) {
    case "acknowledge":
      return call("grievance_acknowledge", { p_id: id, p_version: version });
    case "investigate":
      return call("grievance_investigate", {
        p_id: id,
        p_version: version,
        p_reason: text === "" ? null : text,
      });
    case "resolve":
      return call("grievance_resolve", { p_id: id, p_version: version, p_resolution: text });
    case "reject":
      return call("grievance_reject", { p_id: id, p_version: version, p_reason: text });
    case "escalate":
      return call("grievance_escalate", { p_id: id, p_version: version, p_reason: text });
  }
}
