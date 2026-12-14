import { z } from "zod";

export const auditLogItemSchema = z.object({
  id: z.number(),
  at: z.string(),
  actor_id: z.string().nullable(),
  actor_role: z.string().nullable(),
  action: z.string(),
  target_type: z.string().nullable(),
  target_id: z.string().nullable(),
  reason: z.string().nullable(),
  request_id: z.string().nullable(),
  before: z.record(z.string(), z.unknown()),
  after: z.record(z.string(), z.unknown()),
  row_hash: z.string().nullable(),
});

export const auditLogPageSchema = z.object({
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  items: z.array(auditLogItemSchema),
});

export const auditLogFiltersSchema = z.object({
  actor_roles: z.array(z.string()),
  actions: z.array(z.string()),
  target_types: z.array(z.string()),
});

export type AuditLogItem = z.infer<typeof auditLogItemSchema>;
export type AuditLogPage = z.infer<typeof auditLogPageSchema>;
export type AuditLogFilters = z.infer<typeof auditLogFiltersSchema>;
