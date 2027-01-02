import { z } from "zod";

/** Response shapes of the 0112 staff-access RPCs (supabase/migrations/0112_staff_access.sql). Never a full phone number, email or factor id. */
export const personRef = z.object({ user_id: z.string(), display_name: z.string().nullable() });

export const roleRowSchema = z.object({
  source: z.enum(["membership", "legacy"]),
  id: z.string(),
  role_code: z.string(),
  status: z.enum(["invited", "active", "suspended", "removed"]),
  granted_at: z.string(),
  version: z.number(),
  invite_expires_at: z.string().nullable(),
  invite_expired: z.boolean(),
  granted_by: personRef.nullable().optional(),
});

export const staffItemSchema = z.object({
  user_id: z.string(),
  display_name: z.string().nullable(),
  masked_phone: z.string().nullable(),
  /** `no_profile` (0305) or, from an older database, null: the person holds a role but has no profile row. Never reject the page for it. */
  profile_status: z.string().nullable(),
  mfa_verified: z.boolean(),
  open_request: z.boolean(),
  roles: z.array(roleRowSchema),
});
export const staffPageSchema = z.object({
  items: z.array(staffItemSchema),
  next: z.object({ user_id: z.string() }).nullable(),
});

export const requestSchema = z.object({
  id: z.string(),
  kind: z.enum(["grant", "restore", "suspend", "remove"]),
  version: z.number(),
  status: z.enum(["requested", "approved", "rejected", "cancelled", "expired"]),
  role_code: z.string(),
  target: personRef.extend({ masked_phone: z.string().nullable() }),
  requested_by: personRef,
  requested_at: z.string(),
  expires_at: z.string(),
  reason: z.string().nullable(),
  decided_at: z.string().nullable(),
  decision_reason: z.string().nullable(),
  decided_by: personRef.nullable(),
  can_decide: z.boolean(),
  can_cancel: z.boolean(),
});
export const requestPageSchema = z.object({
  items: z.array(requestSchema),
  next: z.object({ at: z.string(), id: z.string() }).nullable(),
});

export const staffDetailSchema = z.object({
  user_id: z.string(),
  display_name: z.string().nullable(),
  masked_phone: z.string().nullable(),
  profile_status: z.string().nullable(),
  mfa_verified: z.boolean(),
  can_enrol: z.boolean(),
  roles: z.array(roleRowSchema),
  requests: z.array(requestSchema),
  history: z.array(
    z.object({
      at: z.string(),
      action: z.string(),
      reason: z.string().nullable(),
      role_code: z.string().nullable(),
      actor: personRef,
    }),
  ),
});

export const rolesSchema = z.object({
  roles: z.array(
    z.object({
      code: z.string(),
      description: z.string().nullable(),
      is_system: z.boolean(),
      permissions: z.array(z.string()),
      holders: z.number(),
    }),
  ),
  permission_keys: z.array(z.string()),
  draft: z.boolean(),
  invite_expiry_days: z.number(),
  request_expiry_days: z.number(),
});

export const grantResultSchema = z.union([
  z.object({ found: z.literal(false) }),
  z.object({
    found: z.literal(true),
    request: requestSchema,
    invite_expiry_days: z.number(),
  }),
]);

/** staff_suspend / staff_remove: executed at once, or opened as a request that needs a second person. */
export const changeResultSchema = z.object({
  executed: z.boolean(),
  request: requestSchema.optional(),
  result: z.unknown().optional(),
});

export type RoleRow = z.infer<typeof roleRowSchema>;
export type StaffItem = z.infer<typeof staffItemSchema>;
export type StaffPage = z.infer<typeof staffPageSchema>;
export type StaffCursor = NonNullable<StaffPage["next"]>;
export type StaffRequest = z.infer<typeof requestSchema>;
export type RequestPage = z.infer<typeof requestPageSchema>;
export type RequestCursor = NonNullable<RequestPage["next"]>;
export type StaffDetail = z.infer<typeof staffDetailSchema>;
export type RolesList = z.infer<typeof rolesSchema>;
export type GrantResult = z.infer<typeof grantResultSchema>;
export type ChangeResult = z.infer<typeof changeResultSchema>;
