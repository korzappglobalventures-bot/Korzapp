"use server";

// Grievance Server Actions. Inputs are validated BEFORE any RPC; raw database text is never shown,
// only the stable error code (mapped to a translated message by the calling component).
import { RpcError, callRpc, optStr, rec, str } from "../../lib/rpc";
import type { GrievanceStatusState, SubmitGrievanceState } from "./action-types";

const MAX_NAME = 120;
const MAX_DESCRIPTION = 4000;
const PHONE = /^\+91[6-9][0-9]{9}$/;
const BARE_MOBILE = /^[6-9][0-9]{9}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const AGAINST_TYPES = new Set(["seller", "platform", "delivery", "listing", "other"]);

const seqNow = () => Date.now();
function codeOf(e: unknown): string {
  return e instanceof RpcError ? e.code : "network";
}

/** A bare 10-digit Indian mobile number is accepted and normalised to E.164; an email passes through. */
function normalizeContact(raw: string): string {
  const trimmed = raw.trim();
  return BARE_MOBILE.test(trimmed) ? `+91${trimmed}` : trimmed;
}

/**
 * Raises a formal grievance (`api.submit_grievance`, anon or signed in). The reference number and
 * the two deadlines (48 h acknowledge, 1 month resolve) come back from the database, never computed
 * here, so a later config change can never silently move an already-issued deadline.
 */
export async function submitGrievance(
  _prev: SubmitGrievanceState,
  formData: FormData,
): Promise<SubmitGrievanceState> {
  const name = formData.get("name");
  const rawContact = formData.get("contact");
  const against = formData.get("category");
  const message = formData.get("message");
  const rawOrderNo = formData.get("orderNumber");

  if (typeof name !== "string" || name.trim().length === 0 || name.trim().length > MAX_NAME) {
    return { status: "error", code: "invalid_input", seq: seqNow() };
  }
  if (typeof rawContact !== "string" || rawContact.trim().length === 0) {
    return { status: "error", code: "invalid_contact", seq: seqNow() };
  }
  const contact = normalizeContact(rawContact);
  if (!PHONE.test(contact) && !EMAIL.test(contact)) {
    return { status: "error", code: "invalid_contact", seq: seqNow() };
  }
  if (typeof against !== "string" || !AGAINST_TYPES.has(against)) {
    return { status: "error", code: "invalid_input", seq: seqNow() };
  }
  if (
    typeof message !== "string" ||
    message.trim().length === 0 ||
    message.trim().length > MAX_DESCRIPTION
  ) {
    return { status: "error", code: "invalid_input", seq: seqNow() };
  }
  const orderNo =
    typeof rawOrderNo === "string" && rawOrderNo.trim().length > 0 ? rawOrderNo.trim() : null;

  try {
    const res = rec(
      await callRpc("submit_grievance", {
        p_name: name.trim(),
        p_contact: contact,
        p_against_type: against,
        p_description: message.trim(),
        p_order_no: orderNo,
        p_idempotency_key: crypto.randomUUID(),
      }),
      "submit_grievance response",
    );
    return {
      status: "ok",
      grievanceNo: str(res["grievance_no"], "grievance_no"),
      acknowledgeDueAt: str(res["acknowledge_due_at"], "acknowledge_due_at"),
      resolveDueAt: str(res["resolve_due_at"], "resolve_due_at"),
      seq: seqNow(),
    };
  } catch (e) {
    return { status: "error", code: codeOf(e), seq: seqNow() };
  }
}

/** Looks up a grievance by reference number and the contact used at submission (`api.grievance_status`). */
export async function checkGrievanceStatus(
  _prev: GrievanceStatusState,
  formData: FormData,
): Promise<GrievanceStatusState> {
  const refNo = formData.get("reference");
  const rawContact = formData.get("contact");
  if (typeof refNo !== "string" || refNo.trim().length === 0) {
    return { status: "error", code: "invalid_input", seq: seqNow() };
  }
  if (typeof rawContact !== "string" || rawContact.trim().length === 0) {
    return { status: "error", code: "invalid_input", seq: seqNow() };
  }
  const contact = normalizeContact(rawContact);

  try {
    const res = rec(
      await callRpc("grievance_status", {
        p_grievance_no: refNo.trim(),
        p_contact: contact,
      }),
      "grievance_status response",
    );
    return {
      status: "ok",
      result: {
        grievanceNo: str(res["grievance_no"], "grievance_no"),
        status: str(res["status"], "status"),
        receivedAt: str(res["received_at"], "received_at"),
        acknowledgeDueAt: str(res["acknowledge_due_at"], "acknowledge_due_at"),
        acknowledgedAt: optStr(res["acknowledged_at"], "acknowledged_at"),
        resolveDueAt: str(res["resolve_due_at"], "resolve_due_at"),
        resolvedAt: optStr(res["resolved_at"], "resolved_at"),
      },
      seq: seqNow(),
    };
  } catch (e) {
    return { status: "error", code: codeOf(e), seq: seqNow() };
  }
}
