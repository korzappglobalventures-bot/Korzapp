// DEV ONLY test sign-in (DBSCHEMA C-216). When the build flag VITE_DEV_OTP=1 is set, any Indian number can sign in with the test code
// through the Edge Function dev-otp-signin, which answers "dev" only on the dev project, only for numbers it created itself. Anything else
// (flag off, function off, a real or staff account, a network error) falls back to the normal SMS flow, so this can never lock a person out.
import { env } from "../../lib/env";

const devPhones = new Set<string>();

type Reply = { status: number; body: { mode?: string; password?: string; error?: string } };

async function call(body: Record<string, string>): Promise<Reply | null> {
  try {
    const res = await fetch(`${env.supabaseUrl}/functions/v1/dev-otp-signin`, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: env.supabasePublishableKey },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Reply["body"] };
  } catch {
    return null;
  }
}

/** True when this number is in dev mode: no SMS is needed and the test code is accepted. */
export async function startDevOtp(e164: string): Promise<boolean> {
  devPhones.delete(e164);
  if (!env.devOtp) return false;
  const r = await call({ action: "start", phone: e164 });
  if (r?.status === 200 && r.body.mode === "dev") {
    devPhones.add(e164);
    return true;
  }
  return false;
}

export function isDevOtpPhone(e164: string): boolean {
  return env.devOtp && devPhones.has(e164);
}

export type DevVerify =
  | { ok: true; password: string }
  | { ok: false; error: "invalid_code" | "rate_limited" | "unavailable" | "network" };

export async function verifyDevOtp(e164: string, code: string): Promise<DevVerify> {
  const r = await call({ action: "verify", phone: e164, code });
  if (!r) return { ok: false, error: "network" };
  if (r.status === 200 && typeof r.body.password === "string")
    return { ok: true, password: r.body.password };
  if (r.status === 401) return { ok: false, error: "invalid_code" };
  if (r.status === 429) return { ok: false, error: "rate_limited" };
  return { ok: false, error: "unavailable" };
}
