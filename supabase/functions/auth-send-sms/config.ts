// Environment contract for auth-send-sms. Everything fails CLOSED: a missing or contradictory
// setting makes the function refuse every request (500), it never falls back to something
// permissive. Error strings name the variable only, never its value.
//
// Secrets this function expects (RULES section 2: name the secret next to where it is read):
//   SEND_SMS_HOOK_SECRET   `v1,whsec_<base64>` from Dashboard > Auth > Hooks. Several secrets
//                          separated by `|` are accepted so rotation has an overlap window.
//   MSG91_AUTH_KEY         only when SMS_PROVIDER=msg91
//   MSG91_OTP_TEMPLATE_ID  only when SMS_PROVIDER=msg91 (the DLT-approved OTP template in MSG91)
// Plain settings:
//   APP_ENV                local | dev | staging | production. UNSET MEANS production (strictest).
//   SMS_PROVIDER           sandbox | msg91 | disabled (disabled is the kill switch, docs/05 section 9)
//   SMS_SANDBOX_LOG_OTP    "true" prints the OTP in the sandbox log line. local/dev only.

import { isUsableSecret, MIN_SECRET_BYTES, splitSecrets } from "./standard-webhooks.ts";

export type AppEnv = "local" | "dev" | "staging" | "production";
export type ProviderName = "sandbox" | "msg91" | "disabled";

export interface Config {
  appEnv: AppEnv;
  hookSecrets: string[];
  provider: ProviderName;
  sandboxLogOtp: boolean;
  msg91: { authKey: string; templateId: string } | null;
}

export type ConfigResult = { ok: true; config: Config } | { ok: false; errors: string[] };

const APP_ENVS: readonly AppEnv[] = ["local", "dev", "staging", "production"];
const PROVIDERS: readonly ProviderName[] = ["sandbox", "msg91", "disabled"];

function nonEmpty(value: string | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

export function loadConfig(env: Record<string, string | undefined>): ConfigResult {
  const errors: string[] = [];

  const rawEnv = nonEmpty(env["APP_ENV"]) ?? "production";
  const appEnv = APP_ENVS.find((e) => e === rawEnv);
  if (!appEnv) errors.push("APP_ENV must be one of local, dev, staging, production");
  const isProd = appEnv === "production";
  const devLike = appEnv === "local" || appEnv === "dev";

  const hookSecrets = splitSecrets(env["SEND_SMS_HOOK_SECRET"] ?? "");
  if (hookSecrets.length === 0) errors.push("SEND_SMS_HOOK_SECRET is required");
  else if (!hookSecrets.every(isUsableSecret)) {
    errors.push(
      `SEND_SMS_HOOK_SECRET must be v1,whsec_<base64> of at least ${MIN_SECRET_BYTES} bytes (separate several with |)`,
    );
  }

  // The sandbox default exists so a fresh dev project works without keys; any other environment
  // must choose explicitly so a forgotten variable cannot silently swallow real OTPs.
  const rawProvider = nonEmpty(env["SMS_PROVIDER"]) ?? (devLike ? "sandbox" : null);
  const provider = PROVIDERS.find((p) => p === rawProvider);
  if (!provider) errors.push("SMS_PROVIDER must be one of sandbox, msg91, disabled");
  if (provider === "sandbox" && isProd)
    errors.push("SMS_PROVIDER=sandbox is not allowed in production");

  const sandboxLogOtp = nonEmpty(env["SMS_SANDBOX_LOG_OTP"]) === "true";
  if (sandboxLogOtp && !devLike) errors.push("SMS_SANDBOX_LOG_OTP is only allowed in local or dev");

  let msg91: Config["msg91"] = null;
  if (provider === "msg91") {
    const authKey = nonEmpty(env["MSG91_AUTH_KEY"]);
    const templateId = nonEmpty(env["MSG91_OTP_TEMPLATE_ID"]);
    if (!authKey) errors.push("MSG91_AUTH_KEY is required when SMS_PROVIDER=msg91");
    if (!templateId) errors.push("MSG91_OTP_TEMPLATE_ID is required when SMS_PROVIDER=msg91");
    if (authKey && templateId) msg91 = { authKey, templateId };
  }

  if (errors.length > 0 || !appEnv || !provider) return { ok: false, errors };
  return { ok: true, config: { appEnv, hookSecrets, provider, sandboxLogOtp, msg91 } };
}
