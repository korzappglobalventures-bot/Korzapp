import { supabase } from "../../lib/supabase";
import {
  changeResultSchema,
  grantResultSchema,
  requestPageSchema,
  requestSchema,
  rolesSchema,
  staffDetailSchema,
  staffPageSchema,
  type RequestCursor,
  type StaffCursor,
} from "./schema";

export const STAFF_PAGE_SIZE = 20;

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden", "maker_checker", "last_super_admin"). */
export class StaffApiError extends Error {}

async function call(name: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new StaffApiError(error.message);
  return data;
}

export const fetchStaff = async (after: StaffCursor | null) =>
  staffPageSchema.parse(
    await call("admin_staff_list", {
      p_status: null,
      p_role: null,
      p_limit: STAFF_PAGE_SIZE,
      p_after: after,
    }),
  );

/** Opening a person writes an audit row. */
export const fetchStaffDetail = async (userId: string) =>
  staffDetailSchema.parse(await call("admin_staff_detail", { p_user_id: userId }));

export const fetchRoles = async () => rolesSchema.parse(await call("admin_roles_list"));

export const fetchRequests = async (status: "open" | "closed", after: RequestCursor | null) =>
  requestPageSchema.parse(
    await call("admin_staff_requests", {
      p_status: status,
      p_limit: STAFF_PAGE_SIZE,
      p_after: after,
    }),
  );

export const requestGrant = async (a: {
  phone: string;
  roleCode: string;
  reason: string | null;
  idempotencyKey: string;
}) =>
  grantResultSchema.parse(
    await call("staff_request_grant", {
      p_phone: a.phone,
      p_role_code: a.roleCode,
      p_reason: a.reason,
      p_idempotency_key: a.idempotencyKey,
    }),
  );

export const decideRequest = async (a: {
  id: string;
  decision: "approve" | "reject";
  reason: string | null;
  expectedVersion: number;
  idempotencyKey: string;
}) =>
  requestSchema.parse(
    await call("staff_decide_request", {
      p_request_id: a.id,
      p_decision: a.decision,
      p_reason: a.reason,
      p_expected_version: a.expectedVersion,
      p_idempotency_key: a.idempotencyKey,
    }),
  );

export const cancelRequest = async (a: {
  id: string;
  expectedVersion: number;
  idempotencyKey: string;
}) =>
  requestSchema.parse(
    await call("staff_cancel_request", {
      p_request_id: a.id,
      p_expected_version: a.expectedVersion,
      p_idempotency_key: a.idempotencyKey,
    }),
  );

export type ChangeArgs =
  | {
      kind: "suspend" | "restore";
      membershipId: string;
      reason: string;
      expectedVersion: number;
      idempotencyKey: string;
    }
  | {
      kind: "remove";
      membershipId: string | null;
      legacyId: number | null;
      reason: string;
      expectedVersion: number | null;
      idempotencyKey: string;
    };

export async function changeAccess(a: ChangeArgs) {
  if (a.kind === "remove") {
    return changeResultSchema.parse(
      await call("staff_remove", {
        p_membership_id: a.membershipId,
        p_legacy_id: a.legacyId,
        p_reason: a.reason,
        p_expected_version: a.expectedVersion,
        p_idempotency_key: a.idempotencyKey,
      }),
    );
  }
  return changeResultSchema.parse(
    await call(a.kind === "suspend" ? "staff_suspend" : "staff_restore", {
      p_membership_id: a.membershipId,
      p_reason: a.reason,
      p_expected_version: a.expectedVersion,
      p_idempotency_key: a.idempotencyKey,
    }),
  );
}
