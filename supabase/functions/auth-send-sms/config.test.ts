import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

const SECRET = "v1,whsec_dGhyb3dhd2F5dGhyb3dhd2F5dGhyb3dhd2F5";

function errorsOf(env: Record<string, string | undefined>): string[] {
  const r = loadConfig(env);
  if (r.ok) throw new Error("expected config to be rejected");
  return r.errors;
}

describe("loadConfig", () => {
  it("defaults to the sandbox provider in dev", () => {
    const r = loadConfig({ APP_ENV: "dev", SEND_SMS_HOOK_SECRET: SECRET });
    expect(r.ok && r.config).toMatchObject({
      appEnv: "dev",
      provider: "sandbox",
      sandboxLogOtp: false,
      msg91: null,
    });
  });

  it("allows OTP logging in the sandbox for dev and local", () => {
    for (const appEnv of ["dev", "local"]) {
      const r = loadConfig({
        APP_ENV: appEnv,
        SEND_SMS_HOOK_SECRET: SECRET,
        SMS_SANDBOX_LOG_OTP: "true",
      });
      expect(r.ok && r.config.sandboxLogOtp).toBe(true);
    }
  });

  it("treats an unset APP_ENV as production and then refuses the sandbox default", () => {
    expect(errorsOf({ SEND_SMS_HOOK_SECRET: SECRET })).toContain(
      "SMS_PROVIDER must be one of sandbox, msg91, disabled",
    );
  });

  it("refuses the sandbox in production even when chosen explicitly", () => {
    expect(
      errorsOf({ APP_ENV: "production", SEND_SMS_HOOK_SECRET: SECRET, SMS_PROVIDER: "sandbox" }),
    ).toContain("SMS_PROVIDER=sandbox is not allowed in production");
  });

  it("requires an explicit provider in staging", () => {
    expect(errorsOf({ APP_ENV: "staging", SEND_SMS_HOOK_SECRET: SECRET })).toHaveLength(1);
  });

  it("allows the sandbox in staging when chosen explicitly", () => {
    const r = loadConfig({
      APP_ENV: "staging",
      SEND_SMS_HOOK_SECRET: SECRET,
      SMS_PROVIDER: "sandbox",
    });
    expect(r.ok).toBe(true);
  });

  it.each(["staging", "production"])("refuses OTP logging in %s", (appEnv) => {
    expect(
      errorsOf({
        APP_ENV: appEnv,
        SEND_SMS_HOOK_SECRET: SECRET,
        SMS_PROVIDER: "disabled",
        SMS_SANDBOX_LOG_OTP: "true",
      }),
    ).toContain("SMS_SANDBOX_LOG_OTP is only allowed in local or dev");
  });

  it("requires the hook secret", () => {
    expect(errorsOf({ APP_ENV: "dev" })).toContain("SEND_SMS_HOOK_SECRET is required");
    expect(errorsOf({ APP_ENV: "dev", SEND_SMS_HOOK_SECRET: "  " })).toContain(
      "SEND_SMS_HOOK_SECRET is required",
    );
  });

  it("splits rotated secrets", () => {
    const other = `v1,whsec_${Buffer.from("fedcba9876543210fedcba9876543210").toString("base64")}`;
    const r = loadConfig({ APP_ENV: "dev", SEND_SMS_HOOK_SECRET: `${SECRET}|${other}` });
    expect(r.ok && r.config.hookSecrets).toHaveLength(2);
  });

  it.each([
    ["a one-byte secret", "v1,whsec_AA=="],
    ["a short typo secret", "v1,whsec_QQ=="],
    ["a secret with no whsec_ prefix", Buffer.alloc(32, 7).toString("base64")],
    ["a secret that is not base64", "v1,whsec_%%%%"],
  ])("rejects %s", (_label, secret) => {
    const errors = errorsOf({ APP_ENV: "dev", SEND_SMS_HOOK_SECRET: secret });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("SEND_SMS_HOOK_SECRET must be");
  });

  it("rejects the whole setting if any rotated secret is weak", () => {
    expect(
      errorsOf({ APP_ENV: "dev", SEND_SMS_HOOK_SECRET: `${SECRET}|v1,whsec_AA==` }),
    ).toHaveLength(1);
  });

  it("rejects an unknown APP_ENV or provider", () => {
    expect(errorsOf({ APP_ENV: "prod", SEND_SMS_HOOK_SECRET: SECRET })).toContain(
      "APP_ENV must be one of local, dev, staging, production",
    );
    expect(
      errorsOf({ APP_ENV: "dev", SEND_SMS_HOOK_SECRET: SECRET, SMS_PROVIDER: "twilio" }),
    ).toEqual(["SMS_PROVIDER must be one of sandbox, msg91, disabled"]);
  });

  describe("msg91", () => {
    const base = { APP_ENV: "production", SEND_SMS_HOOK_SECRET: SECRET, SMS_PROVIDER: "msg91" };

    it("requires the auth key and template id", () => {
      expect(errorsOf(base)).toEqual([
        "MSG91_AUTH_KEY is required when SMS_PROVIDER=msg91",
        "MSG91_OTP_TEMPLATE_ID is required when SMS_PROVIDER=msg91",
      ]);
    });

    it("accepts a complete msg91 setup in production", () => {
      const r = loadConfig({ ...base, MSG91_AUTH_KEY: "k", MSG91_OTP_TEMPLATE_ID: "t" });
      expect(r.ok && r.config.msg91).toEqual({ authKey: "k", templateId: "t" });
    });

    it("does not demand msg91 keys for the sandbox or the kill switch", () => {
      expect(loadConfig({ APP_ENV: "dev", SEND_SMS_HOOK_SECRET: SECRET }).ok).toBe(true);
      expect(loadConfig({ ...base, SMS_PROVIDER: "disabled" }).ok).toBe(true);
    });
  });

  it("never echoes a secret value in an error", () => {
    const errors = errorsOf({
      APP_ENV: "production",
      SEND_SMS_HOOK_SECRET: SECRET,
      SMS_PROVIDER: "msg91",
      MSG91_AUTH_KEY: "super-secret-key",
    });
    expect(JSON.stringify(errors)).not.toContain("super-secret-key");
    expect(JSON.stringify(errors)).not.toContain(SECRET);
  });
});
