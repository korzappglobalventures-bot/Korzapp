import { supabase } from "../../lib/supabase";
import { applicationSchema, type Application } from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "not_found"). Network failures carry none. */
export class ApplicationApiError extends Error {}

/** Migration 0047. A null id resolves the caller's only application. */
export async function fetchApplication(): Promise<Application> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("get_my_application", { p_seller_id: null });
  if (error) throw new ApplicationApiError(error.message);
  return applicationSchema.parse(data);
}

/**
 * api.create_seller_application (migration 0053). Until that migration is applied the call fails with "could not find the function"
 * and the form shows the "not available yet" message. Waits for the server; no optimistic state.
 */
export async function createApplication(args: {
  displayName: string;
  taxSegment: string;
  homeStateCode: string;
  idempotencyKey: string;
}): Promise<Application> {
  const { data, error } = await supabase.schema("api").rpc("create_seller_application", {
    p_display_name: args.displayName,
    p_tax_segment: args.taxSegment,
    p_home_state_code: args.homeStateCode,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new ApplicationApiError(error.message);
  return applicationSchema.parse(data);
}

/** The write RPCs of migration 0053 all answer with the full application, so the cache is replaced from the reply. */
async function callWrite(name: string, args: Record<string, unknown>): Promise<Application> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new ApplicationApiError(error.message);
  return applicationSchema.parse(data);
}

/** Notice wording is [TBD] with the client; the version is recorded with the consent so the text can change later. */
export const CONSENT_NOTICE_VERSION = "v0-draft";

export interface DetailsPatch {
  legal_name?: string | null;
  gstin?: string | null;
  enrolment_number?: string | null;
  udyam_number?: string | null;
  pan?: { enc: string; last4: string; key_id: string };
  /** Migration 0053: a new pending primary account. The plain number never travels here, only ciphertext and the last four digits. */
  bank?: {
    holder: string;
    ifsc: string;
    account_enc: string;
    account_last4: string;
    key_id: string;
  };
  /** Migration 0053: the seller's pickup address (updates the active one, or adds it). */
  warehouse?: { label: string; address: Record<string, string>; pincode: string };
}

export function updateApplication(args: {
  sellerId: string;
  expectedVersion: number;
  patch: DetailsPatch;
  idempotencyKey: string;
}): Promise<Application> {
  return callWrite("update_seller_application", {
    p_seller_id: args.sellerId,
    p_expected_version: args.expectedVersion,
    p_patch: args.patch,
    p_idempotency_key: args.idempotencyKey,
  });
}

export function recordConsent(args: {
  sellerId: string;
  idempotencyKey: string;
}): Promise<Application> {
  return callWrite("record_consent", {
    p_seller_id: args.sellerId,
    p_notice_version: CONSENT_NOTICE_VERSION,
    p_idempotency_key: args.idempotencyKey,
  });
}

export function submitApplication(args: {
  sellerId: string;
  expectedVersion: number;
  idempotencyKey: string;
}): Promise<Application> {
  return callWrite("submit_kyc", {
    p_seller_id: args.sellerId,
    p_expected_version: args.expectedVersion,
    p_idempotency_key: args.idempotencyKey,
  });
}

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

export function documentExtension(mime: string): string | null {
  return EXTENSIONS[mime] ?? null;
}

/** Uploads to the private bucket (insert policy: owner or creating agent, path sellers/{id}/{uuid}.ext), then records it. */
export async function uploadDocument(args: {
  sellerId: string;
  docType: string;
  file: File;
  idempotencyKey: string;
}): Promise<Application> {
  const ext = documentExtension(args.file.type);
  if (!ext) throw new ApplicationApiError("file_type");
  if (args.file.size > MAX_DOCUMENT_BYTES) throw new ApplicationApiError("file_size");
  const path = `sellers/${args.sellerId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage
    .from("kyc-documents")
    .upload(path, args.file, { contentType: args.file.type, upsert: false });
  if (error) throw new ApplicationApiError("network");
  return callWrite("add_kyc_document", {
    p_seller_id: args.sellerId,
    p_doc_type: args.docType,
    p_storage_path: path,
    p_idempotency_key: args.idempotencyKey,
  });
}

/** The plain PAN or account number goes to the encrypt Edge Function over TLS and never to the database; only ciphertext + last four come back. */
async function encryptField(
  sellerId: string,
  field: "pan" | "bank_account",
  value: string,
): Promise<{ enc: string; last4: string; key_id: string }> {
  const { data, error } = await supabase.functions.invoke("encrypt-kyc-field", {
    body: { seller_id: sellerId, field, value },
  });
  if (error) {
    let code = "network";
    try {
      const body = (await (error as { context?: Response }).context?.json()) as { error?: string };
      if (body?.error) code = body.error;
    } catch {
      /* keep "network" */
    }
    throw new ApplicationApiError(code);
  }
  const out = data as { enc?: string; last4?: string; key_id?: string };
  if (!out?.enc || !out.last4 || !out.key_id) throw new ApplicationApiError("unknown");
  return { enc: out.enc, last4: out.last4, key_id: out.key_id };
}

export const encryptPan = (sellerId: string, value: string) => encryptField(sellerId, "pan", value);
export const encryptBankAccount = (sellerId: string, value: string) =>
  encryptField(sellerId, "bank_account", value);
