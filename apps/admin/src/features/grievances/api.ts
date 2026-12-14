import { supabase } from "../../lib/supabase";
import {
  detailSchema,
  queueSchema,
  staffSchema,
  type Detail,
  type GrievanceAction,
  type GrievanceStatus,
  type Queue,
  type StaffMember,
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

/** Active officers who can be assigned a grievance (names only), for the assignee picker. */
export async function fetchStaff(): Promise<StaffMember[]> {
  return staffSchema.parse(await call("grievance_staff", {}));
}

/** `assignee` null clears the assignee (it never means "me"). The server checks the version. */
export const assignGrievance = (id: string, version: number, assignee: string | null) =>
  call("grievance_assign", { p_id: id, p_version: version, p_assignee: assignee });

/** The signed-in staff member's id, for "assign to me" and the "mine" label. */
export async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new GrievanceApiError("not_authenticated");
  return id;
}
