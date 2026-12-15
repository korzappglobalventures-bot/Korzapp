import { supabase } from "../../lib/supabase";
import { PAGE_SIZE, REPORT_MAX_BYTES } from "./dark-patterns";
import {
  auditListSchema,
  auditSchema,
  consentSummarySchema,
  erasureDetailSchema,
  erasurePageSchema,
  exportPageSchema,
  overviewSchema,
  type Audit,
  type AuditInput,
  type ConsentSummary,
  type Cursor,
  type ErasureDetail,
  type ErasurePage,
  type ExportPage,
  type Overview,
} from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden", "already_recorded"). */
export class ComplianceApiError extends Error {}

async function call(name: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new ComplianceApiError(error.message);
  return data;
}

export const fetchOverview = async (): Promise<Overview> =>
  overviewSchema.parse(await call("compliance_overview"));

export const fetchErasures = async (
  status: string | null,
  after: Cursor | null,
): Promise<ErasurePage> =>
  erasurePageSchema.parse(
    await call("compliance_erasure_list", { p_status: status, p_limit: PAGE_SIZE, p_after: after }),
  );

/** Opening one request writes one audit row on the server. */
export const fetchErasureDetail = async (id: string): Promise<ErasureDetail> =>
  erasureDetailSchema.parse(await call("compliance_erasure_detail", { p_request_id: id }));

export const fetchExports = async (
  status: string | null,
  after: Cursor | null,
): Promise<ExportPage> =>
  exportPageSchema.parse(
    await call("compliance_export_list", { p_status: status, p_limit: PAGE_SIZE, p_after: after }),
  );

export const fetchConsentSummary = async (): Promise<ConsentSummary> =>
  consentSummarySchema.parse(await call("compliance_consent_summary"));

export const fetchAudits = async (): Promise<Audit[]> =>
  auditListSchema.parse(await call("compliance_audit_list")).items;

/** Does this person hold the key? (UX only: the server checks every call.) */
export async function holdsPermission(key: string): Promise<boolean> {
  const { data, error } = await supabase.schema("api").rpc("holds_permission", { p_key: key });
  return !error && data === true;
}

async function uploadReport(year: number, file: File): Promise<string> {
  if (file.type !== "application/pdf") throw new ComplianceApiError("file_type");
  if (file.size > REPORT_MAX_BYTES) throw new ComplianceApiError("file_size");
  const path = `${year}/${crypto.randomUUID()}.pdf`;
  const { error } = await supabase.storage
    .from("compliance-reports")
    .upload(path, file, { contentType: "application/pdf", upsert: false });
  if (error) throw new ComplianceApiError("network");
  return path;
}

/** Uploads the PDF(s), then records the audit. A file whose record failed stays in the bucket (insert-only policy, no sweep). */
export async function recordAudit(input: AuditInput): Promise<Audit> {
  const reportRef = await uploadReport(input.year, input.report);
  const certificateRef = input.certificate
    ? await uploadReport(input.year, input.certificate)
    : null;
  return auditSchema.parse(
    await call("compliance_record_audit", {
      p_audit_year: input.year,
      p_auditor_name: input.auditorName,
      p_auditor_type: input.auditorType,
      p_conducted_on: input.conductedOn,
      p_scope: input.scope,
      p_result: input.result,
      p_findings: input.findings.map((f) => ({
        pattern: f.pattern,
        outcome: f.outcome,
        note: f.note.trim() === "" ? null : f.note.trim(),
      })),
      p_report_ref: reportRef,
      p_certificate_ref: certificateRef,
      p_displayed_from: input.displayedFrom,
      p_displayed_until: input.displayedUntil,
    }),
  );
}
