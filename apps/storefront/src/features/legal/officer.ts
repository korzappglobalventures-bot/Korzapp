import "server-only";
import { callRpc, optStr, rec } from "../../lib/rpc";

export type OfficerContact = { name: string | null; contact: string | null };

/**
 * The grievance officer's name/contact from `api.grievance_officer_contact` (config-backed; both
 * null until an approved row exists, DESIGN.md 6.2). Never throws: a failed read just falls back
 * to nulls, so the page can show its placeholder instead of breaking.
 */
export async function getGrievanceOfficerContact(): Promise<OfficerContact> {
  try {
    const res = rec(
      await callRpc("grievance_officer_contact"),
      "grievance_officer_contact response",
    );
    return { name: optStr(res["name"], "name"), contact: optStr(res["contact"], "contact") };
  } catch {
    return { name: null, contact: null };
  }
}
