import { describe, expect, it } from "vitest";
import { parseConfig } from "./config.js";

const DB = "postgresql://postgres:secret@db.example.supabase.co:5432/postgres";

describe("parseConfig", () => {
  it("applies safe defaults", () => {
    const cfg = parseConfig({ DATABASE_URL: DB });
    expect(cfg.NODE_ENV).toBe("development");
    expect(cfg.DATABASE_SSL).toBe("verify-full"); // verification is on unless explicitly relaxed
    expect(cfg.WORKER_POOL_MIN).toBe(2);
    expect(cfg.WORKER_POOL_MAX).toBe(10);
    expect(cfg.HEALTH_PORT).toBe(8080);
    expect(cfg.LOG_LEVEL).toBe("info");
    expect(cfg.NOTIFY_POLL_INTERVAL_MS).toBe(1000);
  });

  it("keeps the storage sweep dry-run only unless STORAGE_SWEEP_ALLOW_DELETE is exactly true", () => {
    expect(parseConfig({ DATABASE_URL: DB }).STORAGE_SWEEP_ALLOW_DELETE).toBe(false);
    for (const v of ["", "1", "TRUE", "yes", "false"]) {
      expect(
        parseConfig({ DATABASE_URL: DB, STORAGE_SWEEP_ALLOW_DELETE: v }).STORAGE_SWEEP_ALLOW_DELETE,
      ).toBe(false);
    }
    expect(
      parseConfig({ DATABASE_URL: DB, STORAGE_SWEEP_ALLOW_DELETE: "true" })
        .STORAGE_SWEEP_ALLOW_DELETE,
    ).toBe(true);
    expect(parseConfig({ DATABASE_URL: DB }).STORAGE_SWEEP_INTERVAL_MS).toBe(3600000);
    expect(() => parseConfig({ DATABASE_URL: DB, STORAGE_SWEEP_INTERVAL_MS: "10" })).toThrow(
      /STORAGE_SWEEP_INTERVAL_MS/,
    );
  });

  it("validates NOTIFY_POLL_INTERVAL_MS", () => {
    expect(
      parseConfig({ DATABASE_URL: DB, NOTIFY_POLL_INTERVAL_MS: "250" }).NOTIFY_POLL_INTERVAL_MS,
    ).toBe(250);
    expect(() => parseConfig({ DATABASE_URL: DB, NOTIFY_POLL_INTERVAL_MS: "5" })).toThrow(
      /NOTIFY_POLL_INTERVAL_MS/,
    );
  });

  it("validates REFUND_EXECUTOR_INTERVAL_MS (default 5000, minimum 1000)", () => {
    expect(parseConfig({ DATABASE_URL: DB }).REFUND_EXECUTOR_INTERVAL_MS).toBe(5000);
    expect(
      parseConfig({ DATABASE_URL: DB, REFUND_EXECUTOR_INTERVAL_MS: "1000" })
        .REFUND_EXECUTOR_INTERVAL_MS,
    ).toBe(1000);
    expect(() => parseConfig({ DATABASE_URL: DB, REFUND_EXECUTOR_INTERVAL_MS: "999" })).toThrow(
      /REFUND_EXECUTOR_INTERVAL_MS/,
    );
  });

  it("coerces numeric settings from strings", () => {
    const cfg = parseConfig({ DATABASE_URL: DB, WORKER_POOL_MAX: "15", HEALTH_PORT: "9090" });
    expect(cfg.WORKER_POOL_MAX).toBe(15);
    expect(cfg.HEALTH_PORT).toBe(9090);
  });

  it("requires DATABASE_URL", () => {
    expect(() => parseConfig({})).toThrow(/invalid_worker_config.*DATABASE_URL/);
  });

  it("rejects an unknown DATABASE_SSL mode", () => {
    expect(() => parseConfig({ DATABASE_URL: DB, DATABASE_SSL: "require" })).toThrow(
      /DATABASE_SSL/,
    );
  });

  it("allows relaxed TLS outside production", () => {
    expect(parseConfig({ DATABASE_URL: DB, DATABASE_SSL: "no-verify" }).DATABASE_SSL).toBe(
      "no-verify",
    );
    expect(
      parseConfig({ DATABASE_URL: DB, DATABASE_SSL: "disable", NODE_ENV: "test" }).DATABASE_SSL,
    ).toBe("disable");
  });

  it("refuses to disable certificate verification in production", () => {
    expect(() =>
      parseConfig({ DATABASE_URL: DB, NODE_ENV: "production", DATABASE_SSL: "no-verify" }),
    ).toThrow(/DATABASE_SSL.*verify-full in production/);
    expect(() =>
      parseConfig({ DATABASE_URL: DB, NODE_ENV: "production", DATABASE_SSL: "disable" }),
    ).toThrow(/verify-full in production/);
  });

  it("accepts verify-full in production, with or without a CA file", () => {
    expect(parseConfig({ DATABASE_URL: DB, NODE_ENV: "production" }).DATABASE_SSL).toBe(
      "verify-full",
    );
    const cfg = parseConfig({
      DATABASE_URL: DB,
      NODE_ENV: "production",
      DATABASE_SSL_CA_FILE: "/certs/supabase.pem",
    });
    expect(cfg.DATABASE_SSL_CA_FILE).toBe("/certs/supabase.pem");
  });

  it("reports every problem at once", () => {
    expect(() => parseConfig({ DATABASE_SSL: "nope", LOG_LEVEL: "loud" })).toThrow(
      /DATABASE_URL.*DATABASE_SSL.*LOG_LEVEL|DATABASE_URL.*LOG_LEVEL.*DATABASE_SSL/s,
    );
  });
});
