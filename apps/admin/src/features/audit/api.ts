import { supabase } from "../../lib/supabase";
import {
  auditLogFiltersSchema,
  auditLogPageSchema,
  type AuditLogFilters,
  type AuditLogPage,
} from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden"). */
export class AuditApiError extends Error {}

export async function fetchAuditLog(params: {
  actorRole: string | undefined;
  action: string | undefined;
  targetType: string | undefined;
  limit: number;
  offset: number;
}): Promise<AuditLogPage> {
  const { data, error } = await supabase.schema("api").rpc("get_audit_log", {
    p_actor_role: params.actorRole ?? null,
    p_action: params.action ?? null,
    p_target_type: params.targetType ?? null,
    p_limit: params.limit,
    p_offset: params.offset,
  });
  if (error) throw new AuditApiError(error.message);
  return auditLogPageSchema.parse(data);
}

export async function fetchAuditLogFilters(): Promise<AuditLogFilters> {
  const { data, error } = await supabase.schema("api").rpc("audit_log_filters");
  if (error) throw new AuditApiError(error.message);
  return auditLogFiltersSchema.parse(data);
}
