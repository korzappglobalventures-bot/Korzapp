// Pure builder for the pg Pool settings. Kept separate from db.ts so TLS handling is unit-testable
// without a database. TLS is decided ONLY by DATABASE_SSL / DATABASE_SSL_CA_FILE (see config.ts).
import { readFileSync } from "node:fs";
import type { PoolConfig } from "pg";
import type { WorkerConfig } from "./config.js";

// URL parameters that pg-connection-string turns into its own ssl config. If left in the URL they win
// the merge against our explicit `ssl` option and silently re-enable strict verification.
const SSL_URL_PARAMS = ["sslmode", "ssl", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat"];

/** Removes TLS-related query parameters from a connection URL; other parameters are kept. */
export function stripSslParams(url: string): string {
  const q = url.indexOf("?");
  if (q === -1) return url;
  const params = new URLSearchParams(url.slice(q + 1));
  for (const key of SSL_URL_PARAMS) params.delete(key);
  const rest = params.toString();
  return rest ? `${url.slice(0, q)}?${rest}` : url.slice(0, q);
}

export function buildPoolConfig(
  cfg: WorkerConfig,
  readFile: (path: string) => string = (p) => readFileSync(p, "utf8"),
): PoolConfig {
  const base: PoolConfig = {
    connectionString: stripSslParams(cfg.DATABASE_URL),
    min: cfg.WORKER_POOL_MIN,
    max: cfg.WORKER_POOL_MAX,
    statement_timeout: 15_000,
    idle_in_transaction_session_timeout: 30_000,
  };

  switch (cfg.DATABASE_SSL) {
    case "disable":
      return { ...base, ssl: false };
    case "no-verify":
      return { ...base, ssl: { rejectUnauthorized: false } };
    case "verify-full":
      return {
        ...base,
        ssl: cfg.DATABASE_SSL_CA_FILE
          ? { ca: readFile(cfg.DATABASE_SSL_CA_FILE), rejectUnauthorized: true }
          : { rejectUnauthorized: true },
      };
  }
}
