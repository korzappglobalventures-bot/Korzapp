import { z } from "zod";

/** api.compliance_overview (migration 0116): counts and the effective cooling-off value, nothing personal. */
export const overviewSchema = z.object({
  cooling_off: z.object({ days: z.number(), source: z.string() }),
  erasure: z.record(z.string(), z.number()),
  erasure_pending_blocked: z.number(),
  exports: z.record(z.string(), z.number()),
  sla_breaches: z.array(
    z.object({ subject_type: z.string(), kind: z.string(), count: z.number() }),
  ),
  audit: z.object({ count: z.number(), latest_year: z.number().nullable() }),
});
export type Overview = z.infer<typeof overviewSchema>;

export const cursorSchema = z.object({ k: z.string(), id: z.string() });
export type Cursor = z.infer<typeof cursorSchema>;

/** One erasure request: the phone is eight stars and two digits, null once erased. No user id. */
export const erasureItemSchema = z.object({
  request_id: z.string(),
  status: z.string(),
  requested_at: z.string(),
  due_at: z.string(),
  attempts: z.number(),
  last_error: z.string().nullable(),
  block_reasons: z.array(z.string()),
  completed_at: z.string().nullable(),
  cancelled_at: z.string().nullable(),
  phone_masked: z.string().nullable(),
});
export type ErasureItem = z.infer<typeof erasureItemSchema>;

export const erasureDetailSchema = erasureItemSchema.extend({
  blockers_now: z.array(z.string()).nullable(),
});
export type ErasureDetail = z.infer<typeof erasureDetailSchema>;

const pageOf = <T extends z.ZodTypeAny>(item: T) =>
  z.object({
    items: z.array(item),
    next: cursorSchema.nullable(),
    total: z.number(),
    total_capped: z.boolean(),
  });
export const erasurePageSchema = pageOf(erasureItemSchema);
export type ErasurePage = z.infer<typeof erasurePageSchema>;

/** Status and dates only: no file path, size or user. */
export const exportItemSchema = z.object({
  request_id: z.string(),
  status: z.string(),
  requested_at: z.string(),
  started_at: z.string().nullable(),
  ready_at: z.string().nullable(),
  expires_at: z.string().nullable(),
  attempts: z.number(),
  error_code: z.string().nullable(),
});
export const exportPageSchema = pageOf(exportItemSchema);
export type ExportPage = z.infer<typeof exportPageSchema>;

export const consentSummarySchema = z.object({
  purposes: z.array(
    z.object({
      purpose: z.string(),
      granted: z.number(),
      withdrawn: z.number(),
      changes_30d: z.number(),
    }),
  ),
});
export type ConsentSummary = z.infer<typeof consentSummarySchema>;

export const findingSchema = z.object({
  pattern: z.string(),
  outcome: z.string(),
  note: z.string().nullable().optional(),
});
export type Finding = z.infer<typeof findingSchema>;

/** The signer's id is never returned, only whether the caller recorded it. */
export const auditSchema = z.object({
  id: z.string(),
  audit_year: z.number(),
  auditor_name: z.string(),
  auditor_type: z.string(),
  conducted_on: z.string(),
  scope: z.string(),
  result: z.string(),
  findings: z.array(findingSchema),
  report_ref: z.string(),
  certificate_ref: z.string().nullable(),
  displayed_from: z.string().nullable(),
  displayed_until: z.string().nullable(),
  recorded_at: z.string(),
  recorded_by_me: z.boolean(),
});
export type Audit = z.infer<typeof auditSchema>;
export const auditListSchema = z.object({ items: z.array(auditSchema) });

export interface AuditInput {
  year: number;
  auditorName: string;
  auditorType: string;
  conductedOn: string;
  scope: string;
  result: string;
  findings: { pattern: string; outcome: string; note: string }[];
  report: File;
  certificate: File | null;
  displayedFrom: string | null;
  displayedUntil: string | null;
}
