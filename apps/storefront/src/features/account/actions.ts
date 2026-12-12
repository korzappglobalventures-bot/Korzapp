"use server";

// Account Server Actions. Inputs are validated before the RPC; the database repeats every check and takes the caller from the
// token (no user id is ever sent). The client only gets stable codes. Personal data and signed links are never logged.
import { isLocale, type Locale } from "@korza/i18n";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { callRpc, rec, RpcError, str } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import { localePath } from "../catalog/paths";
import { CONSENT_PURPOSES, type ActionState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const seqNow = () => Date.now();
const ok = (): ActionState => ({ status: "ok", seq: seqNow() });
const fail = (
  code: string,
  extra: Partial<Extract<ActionState, { status: "error" }>> = {},
): ActionState => ({
  status: "error",
  code,
  seq: seqNow(),
  ...extra,
});
const codeOf = (e: unknown) => (e instanceof RpcError ? e.code : "network");
const localeOf = (fd: FormData): Locale => {
  const v = fd.get("locale");
  return isLocale(v) ? v : "en";
};

export async function updateProfile(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const name = typeof fd.get("name") === "string" ? (fd.get("name") as string).trim() : "";
  const email = typeof fd.get("email") === "string" ? (fd.get("email") as string).trim() : "";
  if (name.length > 80) return fail("invalid_input", { field: "display_name" });
  if (email.length > 254 || (email !== "" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)))
    return fail("invalid_input", { field: "email" });
  try {
    await callRpc("update_my_profile", {
      p_display_name: name === "" ? null : name,
      p_email: email === "" ? null : email,
    });
    refresh();
    return ok();
  } catch (e) {
    if (e instanceof RpcError && e.code === "invalid_input")
      return fail("invalid_input", { field: e.detail ?? undefined });
    return fail(codeOf(e));
  }
}

export async function setDefaultAddress(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const id = fd.get("addressId");
  if (typeof id !== "string" || !UUID.test(id)) return fail("invalid_input");
  try {
    await callRpc("set_default_address", { p_address_id: id });
    refresh();
    return ok();
  } catch (e) {
    return fail(codeOf(e));
  }
}

export async function setConsent(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const purpose = fd.get("purpose");
  const granted = fd.get("granted");
  if (typeof purpose !== "string" || !(CONSENT_PURPOSES as readonly string[]).includes(purpose))
    return fail("invalid_input");
  if (granted !== "true" && granted !== "false") return fail("invalid_input");
  try {
    await callRpc("set_my_consent", { p_purpose: purpose, p_granted: granted === "true" });
    refresh();
    return ok();
  } catch (e) {
    return fail(codeOf(e));
  }
}

export async function requestExport(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const locale = localeOf(fd);
  try {
    await callRpc("request_data_export");
    refresh();
    return ok();
  } catch (e) {
    if (e instanceof RpcError && e.code === "rate_limited") {
      // the detail is the next allowed time (ISO); show it in India time
      const at = e.detail ? new Date(e.detail) : null;
      const retryAt =
        at && !Number.isNaN(at.getTime())
          ? new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone: "Asia/Kolkata",
            }).format(at)
          : undefined;
      return fail("rate_limited", { retryAt });
    }
    return fail(codeOf(e));
  }
}

/**
 * Creates a fresh signed link to ONE of the customer's own export files and sends the browser to it. The link is made with the
 * customer's own session (the bucket policy lets them read only their own folder), lasts the configured seconds (default 10
 * minutes), is never stored and never logged. The `download` option makes the browser save the file instead of showing it.
 */
export async function downloadExport(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const id = fd.get("requestId");
  if (typeof id !== "string" || !UUID.test(id)) return fail("invalid_input");
  let url: string;
  try {
    const r = rec(await callRpc("my_export_download", { p_request_id: id }), "download");
    const path = str(r["file_path"], "file_path");
    const ttl = typeof r["ttl_seconds"] === "number" ? r["ttl_seconds"] : 600;
    const supabase = await createClient();
    const { data, error } = await supabase.storage
      .from("data-exports")
      .createSignedUrl(path, ttl, { download: "korza-my-data.json" });
    if (error || !data?.signedUrl) return fail("not_found");
    url = data.signedUrl;
  } catch (e) {
    return fail(codeOf(e));
  }
  redirect(url); // throws; kept outside the try block
}

export async function requestErasure(_prev: ActionState, fd: FormData): Promise<ActionState> {
  if (fd.get("confirm") !== "on") return fail("invalid_input");
  try {
    await callRpc("request_erasure", { p_confirmed: true });
    refresh();
    return ok();
  } catch (e) {
    if (e instanceof RpcError && e.code === "erasure_blocked")
      return fail("erasure_blocked", {
        reasons: (e.detail ?? "").split(",").filter((r) => r !== ""),
      });
    return fail(codeOf(e));
  }
}

export async function cancelErasure(_prev: ActionState, _fd: FormData): Promise<ActionState> {
  try {
    await callRpc("cancel_erasure");
    refresh();
    return ok();
  } catch (e) {
    return fail(codeOf(e));
  }
}

/** Bound to the locale by the page. Ends every session of this account on every device, then goes to sign in. */
export async function signOutEverywhere(locale: string): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "global" });
  redirect(localePath(isLocale(locale) ? locale : "en", "/login"));
}
