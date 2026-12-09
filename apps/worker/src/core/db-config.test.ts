import { describe, expect, it } from "vitest";
import { parseConfig } from "./config.js";
import { buildPoolConfig, stripSslParams } from "./db-config.js";

// A password containing "@" must stay percent-encoded and untouched.
const URL_WITH_PASSWORD = "postgresql://postgres:pa%40ss.word@db.example.supabase.co:5432/postgres";

describe("stripSslParams", () => {
  it("returns a URL without a query string unchanged", () => {
    expect(stripSslParams(URL_WITH_PASSWORD)).toBe(URL_WITH_PASSWORD);
  });

  it("removes sslmode and drops the '?' when nothing else is left", () => {
    expect(stripSslParams(`${URL_WITH_PASSWORD}?sslmode=require`)).toBe(URL_WITH_PASSWORD);
  });

  it("removes every TLS parameter but keeps unrelated ones", () => {
    const out = stripSslParams(
      `${URL_WITH_PASSWORD}?application_name=korza-worker&sslmode=verify-full&sslrootcert=/x.pem&ssl=true`,
    );
    expect(out).toBe(`${URL_WITH_PASSWORD}?application_name=korza-worker`);
  });

  it("does not corrupt a percent-encoded password", () => {
    expect(stripSslParams(`${URL_WITH_PASSWORD}?sslmode=require`)).toContain("pa%40ss.word");
  });
});

describe("buildPoolConfig", () => {
  const base = { DATABASE_URL: `${URL_WITH_PASSWORD}?sslmode=require` };

  it("never leaves sslmode in the connection string (it would override the explicit ssl option)", () => {
    const pool = buildPoolConfig(parseConfig({ ...base, DATABASE_SSL: "no-verify" }));
    expect(pool.connectionString).toBe(URL_WITH_PASSWORD);
  });

  it("verifies the certificate by default", () => {
    const pool = buildPoolConfig(parseConfig(base));
    expect(pool.ssl).toEqual({ rejectUnauthorized: true });
  });

  it("verifies against a supplied CA file", () => {
    const reads: string[] = [];
    const pool = buildPoolConfig(
      parseConfig({ ...base, DATABASE_SSL_CA_FILE: "/certs/supabase.pem" }),
      (p) => {
        reads.push(p);
        return "-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----";
      },
    );
    expect(reads).toEqual(["/certs/supabase.pem"]);
    expect(pool.ssl).toEqual({
      ca: "-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----",
      rejectUnauthorized: true,
    });
  });

  it("encrypts without verifying only when explicitly asked", () => {
    expect(buildPoolConfig(parseConfig({ ...base, DATABASE_SSL: "no-verify" })).ssl).toEqual({
      rejectUnauthorized: false,
    });
  });

  it("turns TLS off for a local Docker database", () => {
    expect(buildPoolConfig(parseConfig({ ...base, DATABASE_SSL: "disable" })).ssl).toBe(false);
  });

  it("carries the pool sizing and timeouts", () => {
    const pool = buildPoolConfig(
      parseConfig({ ...base, WORKER_POOL_MIN: "3", WORKER_POOL_MAX: "12" }),
    );
    expect(pool.min).toBe(3);
    expect(pool.max).toBe(12);
    expect(pool.statement_timeout).toBe(15_000);
    expect(pool.idle_in_transaction_session_timeout).toBe(30_000);
  });
});
